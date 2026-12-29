// M18: the three remaining base classes (cleric / shadowstep / artificer). One cast / effect
// test per new skill, the heal threshold, the party summon (gear_turret), two front rows
// sharing frontShare, and content gating of class changes (online.content).
import { describe, expect, it } from 'vitest';
import {
  canPromote,
  classGated,
  Combat,
  computeStats,
  createCharacter,
  promote,
  type Character,
  type Combatant,
} from '../src/index.js';
import { at, data, dummy, lost, member, p0 } from './combatHelpers.js';
import { loadGameData } from './gameData.js';

const NEW_CLASSES = ['cleric', 'shadowstep', 'artificer'] as const;

/** A class member at level 20 with only `skills` learned (each at the given level). */
function bare(classId: string, skills: Record<string, number>): Character {
  const ch = createCharacter(data);
  ch.level = 20;
  promote(ch, data, classId);
  ch.skills = { ...skills };
  return ch;
}

function solo(ch: Character, seed = 7): Combat {
  return new Combat(data, seed, 'wheatfield_1', [ch], { waves: false });
}

function neverMiss(p: Combatant): void {
  p.stats['hit'] = 1e4;
}

describe('M18 data', () => {
  it('each new class is enabled, gated post_demo and has 4 actives + 4 passives', () => {
    for (const id of NEW_CLASSES) {
      const cls = data.classes.get(id);
      expect(cls?.enabled, id).toBe(true);
      expect(cls?.releaseGate, id).toBe('post_demo');
      const skills = [...data.skills.values()].filter((s) => s.classId === id);
      expect(
        skills.filter((s) => s.kind === 'active'),
        id,
      ).toHaveLength(4);
      expect(
        skills.filter((s) => s.kind === 'passive'),
        id,
      ).toHaveLength(4);
    }
    expect(data.skills.size).toBe(96); // + 48 M20 advanced
  });

  it('grants a class starter weapon the class can use', () => {
    const kit = data.online.account.classStarterItems;
    expect(kit['cleric']?.[0]?.baseId).toBe('staff_1');
    expect(kit['shadowstep']?.[0]?.baseId).toBe('sword_1');
    expect(kit['artificer']?.[0]?.baseId).toBe('bow_1');
  });
});

describe('content gating (online.content)', () => {
  it('local dev (demo false) allows the new classes', () => {
    expect(data.online.content.demo).toBe(false);
    const ch = createCharacter(data);
    ch.level = 10;
    for (const id of NEW_CLASSES) {
      expect(classGated(data, id)).toBe(false);
      expect(canPromote(ch, data, id)).toBeNull();
    }
  });

  it('the demo build refuses class changes into gated classes with class_gated', () => {
    const demo = loadGameData((f) => {
      (f['online.json'] as { content: { demo: boolean } }).content.demo = true;
    });
    const ch = createCharacter(demo);
    ch.level = 10;
    for (const id of NEW_CLASSES) {
      expect(classGated(demo, id)).toBe(true);
      expect(canPromote(ch, demo, id)).toBe('class_gated');
      expect(promote(ch, demo, id)).toBe('class_gated');
    }
    expect(ch.classId).toBe('recruit');
    // the original classes stay open in the demo
    expect(canPromote(ch, demo, 'blade_guard')).toBeNull();
  });
});

describe('cleric', () => {
  it('holy_bolt deals holy magic damage to one target', () => {
    const c = solo(bare('cleric', { holy_bolt: 1 }));
    const a = dummy(c, 10);
    c.cast(p0(c), 'holy_bolt', a, 1, false, true);
    const hits = c.drainEvents().filter((e) => e.type === 'hit' || e.type === 'crit');
    expect(lost(a)).toBeGreaterThan(0);
    expect(hits.some((e) => e['element'] === 'holy' && e['skill'] === 'holy_bolt')).toBe(true);
  });

  it('sanctum_ring hits everything within radius 2 of the target', () => {
    const c = solo(bare('cleric', { sanctum_ring: 1 }));
    const a = dummy(c, 10);
    const b = dummy(c, 11.5);
    const far = dummy(c, 14);
    c.cast(p0(c), 'sanctum_ring', a, 1, false, true);
    expect(lost(a)).toBeGreaterThan(0);
    expect(lost(b)).toBeGreaterThan(0);
    expect(lost(far)).toBe(0);
  });

  it('mending_prayer waits until an ally is below 60% hp, then heals the party 18%', () => {
    const party = [bare('cleric', { mending_prayer: 1 }), member('blade_guard', 20)];
    const c = new Combat(data, 3, 'wheatfield_1', party, { waves: false });
    const cl = at(c.party, 0);
    const bg = at(c.party, 1);
    const a = dummy(c, 10);
    bg.hp = bg.maxHp() * 0.65;
    expect(c.canCast(cl, 'mending_prayer', a)).toBe(false);
    bg.hp = bg.maxHp() * 0.5;
    expect(c.canCast(cl, 'mending_prayer', a)).toBe(true);
    c.cast(cl, 'mending_prayer', a, 1, false, false);
    expect(bg.hp / bg.maxHp()).toBeCloseTo(0.68, 6);
    expect(cl.cooldowns.get('mending_prayer')).toBeGreaterThan(0);
  });

  it('devotion (healPower) raises outgoing heals', () => {
    const plain = new Combat(data, 3, 'wheatfield_1', [
      bare('cleric', { mending_prayer: 1 }),
      member('blade_guard', 20),
    ]);
    const devout = new Combat(data, 3, 'wheatfield_1', [
      bare('cleric', { mending_prayer: 1, devotion: 10 }),
      member('blade_guard', 20),
    ]);
    const healed = (c: Combat): number => {
      const bg = at(c.party, 1);
      bg.hp = bg.maxHp() * 0.3;
      c.cast(at(c.party, 0), 'mending_prayer', null, 1, false, true);
      return bg.hp / bg.maxHp() - 0.3;
    };
    expect(at(devout.party, 0).stat('healPower')).toBeCloseTo(0.3, 6);
    expect(healed(plain)).toBeCloseTo(0.18, 6);
    expect(healed(devout)).toBeCloseTo(0.18 * 1.3, 6);
  });

  it('blessing raises party def by 15% for 10 s', () => {
    const party = [bare('cleric', { blessing: 1 }), bare('blade_guard', {})];
    const c = new Combat(data, 3, 'wheatfield_1', party, { waves: false });
    const bg = at(c.party, 1);
    const before = bg.stat('def');
    c.cast(at(c.party, 0), 'blessing', dummy(c, 10), 1, false, true);
    expect(bg.stat('def')).toBeCloseTo(before * 1.15, 3);
    c.runSeconds(10.2);
    expect(bg.stat('def')).toBeCloseTo(before, 6);
  });

  it('holy_affinity, serene_mind and exorcism', () => {
    const ch = bare('cleric', { holy_affinity: 2, serene_mind: 2, exorcism: 2 });
    const base = computeStats(bare('cleric', {}), data).stats;
    const s = computeStats(ch, data).stats;
    expect(s['dmg_holy']).toBeCloseTo(0.06, 6);
    expect(s['mpRegen'] ?? 0).toBeCloseTo((base['mpRegen'] ?? 0) * 1.1, 6);
    const c = solo(ch);
    p0(c).stats['critChance'] = 0;
    p0(c).stats['magicCrit'] = 0;
    const a = dummy(c, 10);
    a.race = 'undead';
    const b = dummy(c, 12);
    c.deal(p0(c), a, { mult: 1, dtype: 'magic', element: 'none' });
    c.deal(p0(c), b, { mult: 1, dtype: 'magic', element: 'none' });
    expect(lost(a) / lost(b)).toBeGreaterThan(1.06 * 0.9);
    expect(lost(a) / lost(b)).toBeLessThan(1.06 * 1.11);
  });
});

describe('shadowstep', () => {
  it('twin_fang strikes twice', () => {
    const c = solo(bare('shadowstep', { twin_fang: 1 }));
    neverMiss(p0(c));
    const a = dummy(c, 9);
    c.drainEvents();
    c.cast(p0(c), 'twin_fang', a, 1, false, true);
    const evs = c.drainEvents().filter((e) => e.type === 'hit' || e.type === 'crit');
    expect(evs.filter((e) => e['skill'] === 'twin_fang')).toHaveLength(2);
  });

  it('shade_strike deals dark damage and curses about 30% of the time', () => {
    const c = solo(bare('shadowstep', { shade_strike: 1 }));
    const p = p0(c);
    neverMiss(p);
    let cursed = 0;
    const n = 400;
    for (let i = 0; i < n; i++) {
      const a = dummy(c, 9);
      c.cast(p, 'shade_strike', a, 1, false, true);
      if (a.hasStatus('curse')) cursed += 1;
      a.alive = false;
    }
    expect(cursed / n).toBeGreaterThan(0.24);
    expect(cursed / n).toBeLessThan(0.36);
  });

  it('venom_edge always adds 2 poison stacks; toxin_lore raises the per-stack damage', () => {
    const plain = solo(bare('shadowstep', { venom_edge: 1 }));
    const lore = solo(bare('shadowstep', { venom_edge: 1, toxin_lore: 5 }));
    const power: number[] = [];
    for (const c of [plain, lore]) {
      neverMiss(p0(c));
      const a = dummy(c, 9);
      c.cast(p0(c), 'venom_edge', a, 1, false, true);
      expect(a.statuses.get('poison')?.stacks).toBe(2);
      power.push(a.statuses.get('poison')?.power ?? 0);
    }
    expect(at(lore.party, 0).stat('poisonDamage')).toBeCloseTo(0.2, 6);
    expect((power[1] ?? 0) / (power[0] ?? 1)).toBeCloseTo(1.2, 6);
  });

  it('smoke_veil adds 30 flee to self for 6 s', () => {
    const c = solo(bare('shadowstep', { smoke_veil: 1 }));
    const p = p0(c);
    const before = p.stat('flee');
    c.cast(p, 'smoke_veil', dummy(c, 9), 1, false, true);
    expect(p.stat('flee')).toBeCloseTo(before + 30, 6);
    c.runSeconds(6.2);
    expect(p.stat('flee')).toBeCloseTo(before, 6);
  });

  it('keen_edge, shadow_dance and execution', () => {
    const base = computeStats(bare('shadowstep', {}), data).stats;
    const s = computeStats(
      bare('shadowstep', { keen_edge: 3, shadow_dance: 3, execution: 3 }),
      data,
    ).stats;
    expect((s['critChance'] ?? 0) - (base['critChance'] ?? 0)).toBeCloseTo(0.03, 6);
    expect((s['flee'] ?? 0) - (base['flee'] ?? 0)).toBeCloseTo(6, 6);
    expect((s['critDmg'] ?? 0) - (base['critDmg'] ?? 0)).toBeCloseTo(0.09, 6);
  });
});

describe('artificer', () => {
  it('bolt_volley fires 3 bolts', () => {
    const c = solo(bare('artificer', { bolt_volley: 1 }));
    neverMiss(p0(c));
    const a = dummy(c, 9);
    c.drainEvents();
    c.cast(p0(c), 'bolt_volley', a, 1, false, true);
    const evs = c.drainEvents().filter((e) => e.type === 'hit' || e.type === 'crit');
    expect(evs.filter((e) => e['skill'] === 'bolt_volley')).toHaveLength(3);
  });

  it('oil_bomb hits an area with fire', () => {
    const c = solo(bare('artificer', { oil_bomb: 1 }));
    neverMiss(p0(c));
    const a = dummy(c, 9);
    const b = dummy(c, 10.5);
    c.drainEvents();
    c.cast(p0(c), 'oil_bomb', a, 1, false, true);
    expect(lost(a)).toBeGreaterThan(0);
    expect(lost(b)).toBeGreaterThan(0);
    expect(
      c
        .drainEvents()
        .some((e) => (e.type === 'hit' || e.type === 'crit') && e['element'] === 'fire'),
    ).toBe(true);
  });

  it('spring_snare always binds its target', () => {
    const c = solo(bare('artificer', { spring_snare: 1 }));
    neverMiss(p0(c));
    const a = c.spawn('mochi_strawberry', 9);
    a.stats['maxHp'] = 1e7;
    a.hp = 1e7;
    a.element = 'none';
    c.cast(p0(c), 'spring_snare', a, 1, false, true);
    expect(a.hasStatus('bind')).toBe(true);
    expect(a.disabledFor).toBeGreaterThan(0);
  });

  it('gear_turret summons a party turret for 12 s scaled from the owner (tinkering adds)', () => {
    const ch = bare('artificer', { gear_turret: 1, tinkering: 5 });
    const c = solo(ch);
    const p = p0(c);
    c.cast(p, 'gear_turret', dummy(c, 9), 1, false, true);
    expect(c.allies).toHaveLength(1);
    const t = at(c.allies, 0);
    expect(t.side).toBe('party');
    expect(t.isSummon).toBe(true);
    expect(t.ownerUid).toBe(p.uid);
    const share = data.combat.summons['gear_turret']?.powerFromOwner ?? 0;
    expect(share).toBeGreaterThan(0);
    expect(t.stat('atk')).toBeCloseTo(p.stat('atk') * share * 1.2, 6);
    c.runSeconds(12.2);
    expect(c.allies).toHaveLength(0);
    expect(c.totals.deaths).toBe(0);
  });

  it('the turret attacks, its damage counts for the owner, monsters never target it', () => {
    const c = solo(bare('artificer', { gear_turret: 1 }));
    const p = p0(c);
    p.stats['aps'] = 0.01; // the owner itself barely acts
    p.nextAction = 1e6;
    const a = c.spawn('mochi_strawberry', 9);
    a.stats['maxHp'] = 1e7;
    a.hp = 1e7;
    c.cast(p, 'gear_turret', a, 1, false, true);
    const t = at(c.allies, 0);
    t.stats['hit'] = 1e4;
    for (let i = 0; i < 200; i++) expect(c.monsterTarget(a)).toBe(p);
    c.runSeconds(5);
    expect(lost(a)).toBeGreaterThan(0);
    expect(p.dealt).toBeGreaterThan(0);
  });

  it('monsters the turret kills reward the party; the turret itself gives none', () => {
    const c = solo(bare('artificer', { gear_turret: 1 }));
    const p = p0(c);
    p.nextAction = 1e6;
    const a = dummy(c, 9);
    c.cast(p, 'gear_turret', a, 1, false, true);
    const t = at(c.allies, 0);
    t.stats['hit'] = 1e4;
    a.hp = 1;
    c.deal(t, a, { mult: 1, basic: true });
    expect(a.alive).toBe(false);
    expect(c.totals.kills).toBe(1);
    expect(c.totals.summonKills).toBe(0);
    t.hp = 1;
    c.applyDamage(null, t, 10, 'none');
    expect(t.alive).toBe(false);
    expect(c.totals.deaths).toBe(0);
    expect(c.totals.kills).toBe(1);
  });

  it('scavenger, lucky_find and steady_aim', () => {
    const r = computeStats(bare('artificer', { scavenger: 5, lucky_find: 4, steady_aim: 2 }), data);
    const base = computeStats(bare('artificer', {}), data);
    expect(r.economy['goldFind'] ?? 0).toBeCloseTo(0.1, 6);
    expect(r.economy['magicFind'] ?? 0).toBeCloseTo(0.06, 6);
    expect((r.stats['hit'] ?? 0) - (base.stats['hit'] ?? 0)).toBeCloseTo(6, 6);
  });
});

describe('two front rows', () => {
  it('blade_guard + shadowstep split frontShare 0.7 evenly, the back row gets 0.3', () => {
    const party = [member('blade_guard', 20), member('shadowstep', 20), member('cleric', 20)];
    const c = new Combat(data, 11, 'wheatfield_1', party, { waves: false });
    const counts = [0, 0, 0];
    const n = 6000;
    for (let i = 0; i < n; i++) {
      const m = c.spawn('mochi_strawberry', 20);
      const idx = c.party.findIndex((x) => x === c.monsterTarget(m));
      counts[idx] = (counts[idx] ?? 0) + 1;
    }
    const [bg = 0, sh = 0, cl = 0] = counts.map((k) => k / n);
    expect(bg).toBeGreaterThan(0.32);
    expect(bg).toBeLessThan(0.38);
    expect(sh).toBeGreaterThan(0.32);
    expect(sh).toBeLessThan(0.38);
    expect(cl).toBeGreaterThan(0.27);
    expect(cl).toBeLessThan(0.33);
  });
});
