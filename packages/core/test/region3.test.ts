// M19: region 3 (redsand). Map unlock chain from mossgrove into the region, content gating
// (online.content.demo + regions.releaseGate), the third MVP (sand_whale_saha: map,
// scheduling list, abilities, a challenge), the region's legendaries, ilvl 30–45 bases and
// affix tiers, and the timed shield the whale's dive uses.
import { describe, expect, it } from 'vitest';
import {
  canEnterMap,
  challengeMvp,
  Combat,
  createItem,
  mapGated,
  mvpMapId,
  pickBase,
  PRESENTATION_KINDS,
  rollAffix,
  Rng,
  scheduledMvpMaps,
  unlockedMaps,
  type Effect,
} from '../src/index.js';
import { at, data, dummy, lost, member, p0 } from './combatHelpers.js';
import { loadGameData } from './gameData.js';

const REDSAND_MAPS = ['redsand_1', 'redsand_2', 'redsand_nest'] as const;
const NEW_MONSTERS = [
  'datepalm_crab',
  'tumble_cactus',
  'hourglass_beetle',
  'spice_jar_sprite',
  'fennec_bandit',
  'sunbask_lizard',
  'canvas_ray',
  'rusted_anchor_walker',
  'barnacle_deckhand',
  'copper_kettle_lurker',
  'mirage_moth',
  'camelbell_brigand',
  'drowned_helmsman',
  'sandpit_wormmother',
] as const;
const NEW_LEGENDARIES = ['mirage_veil', 'wormmother_maw', 'saha_whalesong'] as const;

const demo = loadGameData((files) => {
  (files['online.json'] as { content: { demo: boolean } }).content.demo = true;
});

function withBonus(classId: string, effects: readonly Effect[]): Combat {
  const ch = member(classId, 45);
  ch.bonusEffects = [...effects];
  return new Combat(data, 7, 'redsand_1', [ch], { waves: false });
}

function legendaryEffects(id: string): Effect[] {
  const leg = data.legendaries.get(id);
  if (leg === undefined) throw new Error(`no legendary ${id}`);
  return leg.effects;
}

describe('M19 data', () => {
  it('three redsand maps chain from mossgrove_hollow over Lv 30–45', () => {
    const chain = REDSAND_MAPS.map((id) => data.maps.get(id));
    expect(chain.map((m) => m?.unlockAfter)).toEqual([
      'mossgrove_hollow',
      'redsand_1',
      'redsand_2',
    ]);
    expect(chain.map((m) => m?.levelRange)).toEqual([
      [30, 35],
      [35, 40],
      [40, 45],
    ]);
    for (const m of chain) expect(m?.regionId).toBe('redsand');
    const nest = data.maps.get('redsand_nest');
    expect(nest?.bossId).toBe('sandpit_wormmother');
    expect(nest?.mvpId).toBe('sand_whale_saha');
  });

  it('14 new monsters (11 normal, 2 elite, 1 boss) with cards, all spawned or the boss', () => {
    const tiers = NEW_MONSTERS.map((id) => data.monsters.get(id)?.tier);
    expect(tiers.filter((t) => t === 'normal')).toHaveLength(11);
    expect(tiers.filter((t) => t === 'elite')).toHaveLength(2);
    expect(tiers.filter((t) => t === 'boss')).toHaveLength(1);
    const spawned = new Set(
      REDSAND_MAPS.flatMap((id) => data.maps.get(id)?.spawns.map((s) => s.monsterId) ?? []),
    );
    for (const id of NEW_MONSTERS) {
      const m = data.monsters.get(id);
      expect(m?.level, id).toBeGreaterThanOrEqual(30);
      expect(m?.level, id).toBeLessThanOrEqual(45);
      expect(data.cards.get(`${id}_card`), id).toBeDefined();
      if (m?.tier !== 'boss') expect(spawned.has(id), id).toBe(true);
    }
  });

  it('sand_whale_saha is no longer a shell and the region page lists every redsand card', () => {
    expect(data.monsters.get('sand_whale_saha')?.shell).toBeUndefined();
    expect(data.monsters.get('sand_whale_saha')?.abilities?.length).toBeGreaterThan(0);
    const region = data.regions.get('redsand');
    expect(region?.mvp).toBe(true);
    expect(region?.releaseGate).toBe('post_demo');
    const page = region?.cardPage?.cards ?? [];
    expect(page).toHaveLength(15);
    for (const id of [...NEW_MONSTERS, 'sand_whale_saha']) expect(page).toContain(`${id}_card`);
    expect(region?.cardPage?.bonus).toEqual([{ kind: 'economy', stat: 'magicFind', value: 0.03 }]);
  });

  it('three legendaries: redsand region, the boss and the MVP', () => {
    const src = NEW_LEGENDARIES.map((id) => data.legendaries.get(id)?.sources);
    expect(src).toEqual([
      { regions: ['redsand'] },
      { monsters: ['sandpit_wormmother'] },
      { monsters: ['sand_whale_saha'] },
    ]);
  });
});

describe('map unlocking (core unlockedMaps)', () => {
  it('opens redsand one map at a time from mossgrove_hollow as the level rises', () => {
    const lv29 = unlockedMaps(data, ['wheatfield_1'], 29);
    expect(lv29).toContain('mossgrove_hollow');
    expect(lv29).not.toContain('redsand_1');
    const lv30 = unlockedMaps(data, lv29, 30);
    expect(lv30).toContain('redsand_1');
    expect(lv30).not.toContain('redsand_2');
    expect(unlockedMaps(data, lv30, 39)).not.toContain('redsand_nest');
    expect(unlockedMaps(data, lv30, 40)).toEqual(expect.arrayContaining([...REDSAND_MAPS]));
  });

  it('needs the previous map: a level alone does not skip the chain', () => {
    // nothing beyond wheatfield_1 recorded but level 45: the chain still opens in order,
    // since every earlier map's level is met too
    expect(unlockedMaps(data, ['wheatfield_1'], 45)).toEqual(
      [...data.maps.values()].filter((m) => m.levelRange[0] <= 45).map((m) => m.id),
    );
    // a map whose predecessor is not open stays closed (wheatfield_1 not listed: start
    // map has no unlockAfter, so it opens itself; with level 0 nothing opens)
    expect(unlockedMaps(data, [], 0)).toEqual([]);
  });

  it('the demo build never opens redsand and refuses to enter it (map_gated)', () => {
    for (const id of REDSAND_MAPS) {
      expect(mapGated(data, id)).toBe(false);
      expect(mapGated(demo, id)).toBe(true);
    }
    expect(mapGated(demo, 'mossgrove_hollow')).toBe(false);
    const open = unlockedMaps(demo, ['wheatfield_1'], 45);
    for (const id of REDSAND_MAPS) expect(open).not.toContain(id);
    expect(open).toContain('mossgrove_hollow');
    expect(canEnterMap(demo, [...REDSAND_MAPS], 'redsand_1')).toBe('map_gated');
    expect(canEnterMap(data, [...REDSAND_MAPS], 'redsand_1')).toBeNull();
    expect(canEnterMap(data, ['wheatfield_1'], 'redsand_1')).toBe('map_locked');
    expect(canEnterMap(data, [], 'nowhere')).toBe('unknown_map');
  });
});

describe('MVP scheduling and sand_whale_saha', () => {
  it('schedules the whale as the third MVP map; the demo build leaves it out', () => {
    // (M21 adds a fourth after it: see region4.test.ts)
    expect([...scheduledMvpMaps(data)].slice(0, 3)).toEqual([
      ['wheatfield_cellar', 'great_mochi'],
      ['mossgrove_hollow', 'ancient_mossking'],
      ['redsand_nest', 'sand_whale_saha'],
    ]);
    expect([...scheduledMvpMaps(demo).keys()]).toEqual(['wheatfield_cellar', 'mossgrove_hollow']);
    expect(mvpMapId(data, 'sand_whale_saha')).toBe('redsand_nest');
  });

  it('dives under the sand at 50% hp (timed shield) and slams the whole party', () => {
    const party = ['blade_guard', 'arcanist', 'ranger'].map((id) => member(id, 45));
    const c = new Combat(data, 5, 'redsand_nest', party, { waves: false });
    const whale = c.spawn('sand_whale_saha', 12);
    const hpBefore = c.party.map((p) => p.hp);
    c.applyDamage(p0(c), whale, whale.maxHp() * 0.55, 'none', 1);
    expect(whale.shield).toBeGreaterThan(0);
    expect(c.party.some((p, i) => p.hp < (hpBefore[i] ?? 0))).toBe(true);
    // the dive soaks the party's hits for its duration, then the shield is gone
    const before = whale.hp;
    c.applyDamage(p0(c), whale, 100, 'none', 1);
    expect(whale.hp).toBe(before);
    c.runSeconds(3.2);
    expect(whale.shield).toBe(0);
  });

  it('a challenge runs to an end with a Lv 45 party (pure, seeded)', () => {
    const party = ['blade_guard', 'arcanist', 'ranger'].map((id) => member(id, 45));
    const a = challengeMvp(data, { party, mvpId: 'sand_whale_saha', seed: 11, pity: 0 });
    const b = challengeMvp(data, { party, mvpId: 'sand_whale_saha', seed: 11, pity: 0 });
    expect(a.seconds).toBeGreaterThan(0);
    expect(a.damage).toBe(b.damage);
    expect(a.script.length).toBeGreaterThan(0);
  });

  it('the challenge script carries the display cues of the dive, the sand wave and the stun', () => {
    // a party that lasts past 50% hp and past the 15 s / 20 s ticks
    const party = ['blade_guard', 'arcanist', 'ranger'].map((id) => member(id, 45));
    const r = challengeMvp(data, { party, mvpId: 'sand_whale_saha', seed: 11, pity: 0 });
    const cues = r.script.filter((e) => e.kind === 'ability');
    for (const e of cues) expect(e.monsterId).toBe('sand_whale_saha');
    const fx = new Set(cues.map((e) => e.fx));
    expect(fx).toEqual(new Set(['burrow', 'sand_wave', 'quake']));
    const dive = cues.find((e) => e.fx === 'burrow');
    expect(dive?.durationMs).toBe(3000);
    // display only: the same fight with the fx tags stripped gives the same result
    const plain = loadGameData((files) => {
      for (const m of files['monsters.json'] as { abilities?: Record<string, unknown>[] }[])
        for (const a of m.abilities ?? []) delete a['fx'];
    });
    const q = challengeMvp(plain, { party, mvpId: 'sand_whale_saha', seed: 11, pity: 0 });
    expect(q.damage).toBe(r.damage);
    expect(q.seconds).toBe(r.seconds);
    // (times may differ by the 1 ms a colliding cue moves its neighbour: compare the rest;
    // M23 hit cues take free ms, so where they land depends on the ability cues too)
    const rest = (s: typeof r.script): unknown[] =>
      s
        .filter((e) => e.kind !== 'ability' && !PRESENTATION_KINDS.includes(e.kind))
        .map((e) => ({ ...e, tMs: 0 }));
    expect(rest(q.script)).toEqual(rest(r.script));
    expect(q.script.some((e) => e.kind === 'ability')).toBe(false);
  });
});

describe('shield durationSec', () => {
  it('a timed shield expires; an untimed one stays', () => {
    const timed = withBonus('arcanist', [
      {
        kind: 'trigger',
        on: 'tick',
        chance: 1,
        cooldownSec: 100,
        action: { do: 'shield', scale: 'maxHp', multiplier: 0.5, durationSec: 2, target: 'self' },
      },
    ]);
    const t = p0(timed);
    t.disabledFor = 1e9;
    timed.runSeconds(1);
    expect(t.shield).toBeGreaterThan(0);
    timed.runSeconds(2.5);
    expect(t.shield).toBe(0);
    const untimed = withBonus('arcanist', [
      {
        kind: 'trigger',
        on: 'tick',
        chance: 1,
        cooldownSec: 100,
        action: { do: 'shield', scale: 'maxHp', multiplier: 0.5, target: 'self' },
      },
    ]);
    const u = p0(untimed);
    u.disabledFor = 1e9;
    untimed.runSeconds(10);
    expect(u.shield).toBeGreaterThan(0);
  });
});

describe('region 3 legendaries', () => {
  it('mirage_veil: being struck may grant +60 flee for 3 s', () => {
    const c = withBonus('ranger', legendaryEffects('mirage_veil'));
    const p = p0(c);
    p.disabledFor = 1e9;
    const base = p.stat('flee');
    const m = dummy(c, 30);
    let tries = 0;
    while (p.buffs.length === 0 && tries < 500) {
      c.applyDamage(m, p, 1, 'none');
      p.hp = p.maxHp();
      tries += 1;
    }
    expect(p.buffs).toHaveLength(1);
    expect(p.stat('flee')).toBeCloseTo(base + 60, 6);
    c.runSeconds(3.2);
    expect(p.stat('flee')).toBeCloseTo(base, 6);
  });

  it('wormmother_maw: a crit splashes earth damage around the target', () => {
    const c = withBonus('blade_guard', legendaryEffects('wormmother_maw'));
    const p = p0(c);
    p.stats['critChance'] = 1;
    p.stats['hit'] = 1e4;
    const a = dummy(c, 10);
    const b = dummy(c, 11);
    const far = dummy(c, 20);
    c.deal(p, a, { mult: 1, dtype: 'physical', element: 'none' });
    expect(lost(b)).toBeGreaterThan(0);
    expect(lost(far)).toBe(0);
  });

  it('saha_whalesong: every 5th hit raises a sand wave around the target', () => {
    const c = withBonus('ranger', legendaryEffects('saha_whalesong'));
    const p = p0(c);
    p.stats['hit'] = 1e4;
    const a = dummy(c, 10);
    const b = dummy(c, 11);
    for (let i = 0; i < 4; i++) c.deal(p, a, { mult: 1, dtype: 'physical', element: 'none' });
    expect(lost(b)).toBe(0);
    c.deal(p, a, { mult: 1, dtype: 'physical', element: 'none' });
    expect(lost(b)).toBeGreaterThan(0);
  });

  it('drop on their sources at their base level', () => {
    const rng = new Rng(3);
    for (const id of NEW_LEGENDARIES) {
      const leg = data.legendaries.get(id);
      const base = data.items.get(leg?.baseId ?? '');
      const it = createItem(data, rng, leg?.baseId ?? '', 'legendary', base?.minIlvl ?? 1, id);
      expect(it.legendaryId).toBe(id);
      expect(base?.minIlvl).toBeGreaterThanOrEqual(30);
    }
  });
});

describe('ilvl 30–45 bases and affix tiers', () => {
  it('every weapon line reaches ilvl 45; armor, offhands and jewelry get a tier past 30', () => {
    for (const w of ['sword', 'staff', 'bow']) {
      for (const lv of [35, 40, 45]) expect(data.items.has(`${w}_${lv}`), `${w}_${lv}`).toBe(true);
      const atks = [30, 35, 40, 45].map((lv) => {
        const b = data.items.get(`${w}_${lv}`);
        return (b?.atk ?? 0) + (b?.matk ?? 0);
      });
      for (let i = 1; i < atks.length; i++) expect(at(atks, i)).toBeGreaterThan(at(atks, i - 1));
    }
    for (const s of ['shield', 'orb', 'quiver', 'head', 'body', 'gloves', 'boots', 'belt']) {
      expect(data.items.get(`${s}_36`)?.minIlvl, s).toBe(36);
    }
    for (const s of ['amulet', 'ring']) {
      expect(data.items.get(`${s}_30`)?.minIlvl, s).toBe(30);
      expect(data.items.get(`${s}_45`)?.minIlvl, s).toBe(45);
    }
  });

  it('a Lv 43 drop picks a base near its ilvl', () => {
    const rng = new Rng(8);
    for (let i = 0; i < 200; i++) {
      const base = data.items.get(pickBase(data, rng, 43));
      expect(base?.minIlvl ?? 0).toBeGreaterThanOrEqual(33);
    }
  });

  it('every affix has tiers at minIlvl 1/10/20/30/40, each above the one before', () => {
    // (M21 adds a minIlvl 50 tier after them: see region4.test.ts)
    for (const [id, a] of data.affixes) {
      expect(
        a.tiers.slice(0, 5).map((t) => t.minIlvl),
        id,
      ).toEqual([1, 10, 20, 30, 40]);
      for (let i = 1; i < a.tiers.length; i++) {
        const prev = at(a.tiers, i - 1);
        const cur = at(a.tiers, i);
        expect(cur.min, id).toBeGreaterThanOrEqual(prev.min);
        expect(cur.max, id).toBeGreaterThan(prev.max);
      }
    }
  });

  it('rollAffix uses the tier at 30 for ilvl 35 and the tier at 40 for ilvl 45', () => {
    const rng = new Rng(21);
    for (let i = 0; i < 300; i++) {
      const r35 = rollAffix(data, rng, 'ring', 35, []);
      const r45 = rollAffix(data, rng, 'ring', 45, []);
      expect(r35?.tier).toBe(3);
      expect(r45?.tier).toBe(4);
      for (const r of [r35, r45]) {
        const tier = data.affixes.get(r?.id ?? '')?.tiers[r?.tier ?? 0];
        expect(r?.value ?? 0).toBeGreaterThanOrEqual((tier?.min ?? 0) - 0.5);
        expect(r?.value ?? 0).toBeLessThanOrEqual((tier?.max ?? 0) + 0.5);
      }
    }
  });
});
