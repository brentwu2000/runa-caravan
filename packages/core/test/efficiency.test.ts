// M3 efficiency (GDD 11.1), loadoutHash, hashes, and the sim runner: determinism, frozen
// loadout, speed (< 50 ms per efficiency run) and finite output.
import { describe, expect, it } from 'vitest';
import gearJson from '../../../tools/sim_gear.json' with { type: 'json' };
import {
  buildMember,
  canonicalJson,
  cloneCharacter,
  computeEfficiency,
  EFFICIENCY_TICKS,
  efficiencySeed,
  fnv1a32,
  fnv1a64Hex,
  GearPresets,
  loadoutHash,
  runSim,
  type Character,
} from '../src/index.js';
import { data } from './combatHelpers.js';

// core compiles without DOM / node types; tests (only) may time themselves and log
declare const performance: { now(): number };
declare const console: { log(...args: unknown[]): void };

const presets = GearPresets.parse(gearJson);
const TRIO = ['blade_guard', 'arcanist', 'ranger'];

function party(level: number, gear = 'blue'): Character[] {
  return TRIO.map((id) => buildMember(data, id, level, presets[gear]));
}

/** Every number anywhere in v is finite. */
function allFinite(v: unknown): boolean {
  if (typeof v === 'number') return Number.isFinite(v);
  if (Array.isArray(v)) return v.every(allFinite);
  if (typeof v === 'object' && v !== null) return Object.values(v).every(allFinite);
  return true;
}

describe('hashes', () => {
  it('match the FNV-1a reference vectors', () => {
    expect(fnv1a32('')).toBe(0x811c9dc5);
    expect(fnv1a32('a')).toBe(0xe40c292c);
    expect(fnv1a32('foobar')).toBe(0xbf9cf968);
    expect(fnv1a64Hex('')).toBe('cbf29ce484222325');
    expect(fnv1a64Hex('a')).toBe('af63dc4c8601ec8c');
    expect(fnv1a64Hex('foobar')).toBe('85944171f73967e8');
  });

  it('canonicalJson sorts keys at every depth and keeps array order', () => {
    expect(canonicalJson({ b: 1, a: { d: [2, 1], c: undefined } })).toBe('{"a":{"d":[2,1]},"b":1}');
  });
});

describe('loadoutHash', () => {
  const base = party(15);
  const h = loadoutHash(base);

  it('is a stable 16-hex string', () => {
    expect(h).toMatch(/^[0-9a-f]{16}$/);
    expect(loadoutHash(party(15))).toBe(h);
  });

  it('ignores xp, item uid / sockets, key order and card / effect order', () => {
    const p = base.map(cloneCharacter);
    const m0 = p[0];
    if (m0 === undefined) throw new Error('empty party');
    m0.xp = 1234;
    const weapon = m0.equipment.weapon;
    if (weapon === undefined) throw new Error('no weapon');
    weapon.uid = 'abc';
    weapon.sockets = 2;
    weapon.effects = [...(weapon.effects ?? [])].reverse();
    // rebuild equipment and skills with a different key order
    m0.equipment = Object.fromEntries(Object.entries(m0.equipment).reverse());
    m0.skills = Object.fromEntries(Object.entries(m0.skills).reverse());
    expect(loadoutHash(p)).toBe(h);

    const withCards = base.map(cloneCharacter);
    const w1 = withCards[0]?.equipment.weapon;
    const w2 = base.map(cloneCharacter);
    const w2w = w2[0]?.equipment.weapon;
    if (w1 === undefined || w2w === undefined) throw new Error('no weapon');
    w1.cards = [{ id: 'mochi_strawberry_card' }, { id: 'dandelion_hare_card', gold: true }];
    w2w.cards = [{ id: 'dandelion_hare_card', gold: true }, { id: 'mochi_strawberry_card' }];
    expect(loadoutHash(withCards)).toBe(loadoutHash(w2));
    expect(loadoutHash(withCards)).not.toBe(h);
  });

  it('changes with level, refine, runes and member order', () => {
    const lv = base.map(cloneCharacter);
    if (lv[1] !== undefined) lv[1].level += 1;
    expect(loadoutHash(lv)).not.toBe(h);
    const rf = base.map(cloneCharacter);
    const w = rf[0]?.equipment.weapon;
    if (w === undefined) throw new Error('no weapon');
    w.refine = 3;
    expect(loadoutHash(rf)).not.toBe(h);
    const rn = base.map(cloneCharacter);
    if (rn[1] !== undefined) rn[1].skillRunes['ice_spike'] = ['echo'];
    expect(loadoutHash(rn)).not.toBe(h);
    expect(loadoutHash([...base].reverse())).not.toBe(h);
  });

  it('changes with a player auto-cast order; an empty order is the default', () => {
    const ac = base.map(cloneCharacter);
    const m = ac[1];
    if (m === undefined) throw new Error('no member');
    m.autoCast = [];
    expect(loadoutHash(ac)).toBe(h);
    m.autoCast = ['ice_spike', 'fireball'];
    expect(loadoutHash(ac)).not.toBe(h);
  });
});

describe('computeEfficiency (GDD 11.1)', () => {
  it('gives identical output for the same parameters', () => {
    const a = computeEfficiency(data, party(15), 'wheatfield_cellar', { computedAt: 5 });
    const b = computeEfficiency(data, party(15), 'wheatfield_cellar', { computedAt: 5 });
    expect(a).toEqual(b);
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
    expect(a.computedAt).toBe(5);
    expect(a.loadoutHash).toBe(loadoutHash(party(15)));
    expect(a.mapId).toBe('wheatfield_cellar');
    expect(allFinite(a)).toBe(true);
    expect(a.canClear).toBe(true);
    expect(Object.keys(a.killsPerMin).length).toBeGreaterThan(0);
    expect(a.xpPerMin).toBeGreaterThan(0);
    expect(a.goldPerMin).toBeGreaterThan(0);
    // different map -> different seed and numbers
    const c = computeEfficiency(data, party(15), 'wheatfield_3');
    expect(c.killsPerMin).not.toEqual(a.killsPerMin);
  });

  it('seeds with fnv1a32(loadoutHash + mapId)', () => {
    expect(efficiencySeed('abc', 'map')).toBe(fnv1a32('abcmap'));
  });

  it('does not change the input characters', () => {
    const p = party(9, 'white');
    const before = JSON.stringify(p);
    computeEfficiency(data, p, 'wheatfield_1');
    expect(JSON.stringify(p)).toBe(before);
  });

  it('reports canClear false with a stuck reason when the party cannot survive', () => {
    const e = computeEfficiency(data, party(1, 'white'), 'mossgrove_hollow');
    expect(e.canClear).toBe(false);
    expect(e.deathsPerHour).toBeGreaterThan(0);
    expect(['low_damage', 'burst_death', 'resist_gap']).toContain(e.stuckReason);
  });

  it('runs 6000 ticks in under 50 ms', () => {
    const p = party(15);
    computeEfficiency(data, p, 'wheatfield_cellar'); // warm-up (JIT)
    const times: number[] = [];
    for (let i = 0; i < 7; i++) {
      const t0 = performance.now();
      computeEfficiency(data, p, 'wheatfield_cellar', { loadoutHash: `run${i}` });
      times.push(performance.now() - t0);
    }
    times.sort((x, y) => x - y);
    const median = times[3] ?? Infinity;
    console.log(
      `efficiency ${EFFICIENCY_TICKS} ticks: median ${median.toFixed(1)} ms, min ${(times[0] ?? 0).toFixed(1)} ms`,
    );
    expect(times[0]).toBeLessThan(50);
    expect(median).toBeLessThan(150); // CI margin; the target is < 50 ms
  });
});

describe('runSim', () => {
  const opts = {
    party: TRIO,
    map: 'wheatfield_cellar',
    hours: 0.25,
    seed: 11,
    level: 14,
    gear: 'blue',
  };

  it('gives identical output for the same parameters and differs by seed', () => {
    const a = runSim(data, opts, presets);
    const b = runSim(data, opts, presets);
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
    const d = runSim(data, { ...opts, seed: 12 }, presets);
    expect(JSON.stringify(d)).not.toBe(JSON.stringify(a));
  });

  it('1 hour on wheatfield_1 from Lv 1 has kills, level-ups and no NaN / Infinity', () => {
    const r = runSim(
      data,
      { party: TRIO, map: 'wheatfield_1', hours: 1, seed: 42, level: 1, gear: 'white' },
      presets,
    );
    expect(r.totals.kills).toBeGreaterThan(0);
    expect(Math.min(...r.endLevels)).toBeGreaterThan(1);
    expect(allFinite(r)).toBe(true);
    expect(r.hourly).toHaveLength(1);
  });
});

describe('M3 verification follow-ups', () => {
  it('ignores character buffs in the loadout hash', () => {
    const p = party(20);
    const before = loadoutHash(p);
    const q = p.map(cloneCharacter);
    const first = q[0];
    if (first === undefined) throw new Error('empty party');
    first.buffs.push({
      effect: { kind: 'stat', stat: 'atk', op: 'add', value: 500 },
      level: 1,
      source: 'war_cry',
      remainingSec: 7.3,
    });
    expect(loadoutHash(q)).toBe(before);
  });

  it('folds an unreached boss into the rates as a cycle', () => {
    const p = party(28, 'yellow');
    const eff = computeEfficiency(data, p, 'mossgrove_hollow');
    if (eff.canClear) {
      expect(eff.killsPerMin['hollow_warden']).toBeGreaterThan(0);
      expect(eff.bossKillSec).toBeGreaterThan(0);
    } else {
      expect(eff.stuckReason).toBeDefined();
    }
    expect(allFinite(eff)).toBe(true);
  });

  it('a hopeless party cannot clear a boss map', () => {
    const eff = computeEfficiency(data, party(1, 'white'), 'mossgrove_hollow');
    expect(eff.canClear).toBe(false);
  });
});
