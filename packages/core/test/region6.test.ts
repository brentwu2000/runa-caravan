// M25: region 6 (frostfang). Map unlock chain from skylibrary_vault into the region, content
// gating (online.content.demo + regions.releaseGate), the sixth MVP (hrimthurs_king: map,
// scheduling list, its frost toll / blizzard / bone rise / glacial wrath phases and their
// display cues, a challenge), divers, the region's legendaries, ilvl 80–90 bases, the
// minIlvl 80 / 90 affix tiers and the ilvl 76+ refine band.
import { describe, expect, it } from 'vitest';
import {
  canEnterMap,
  challengeMvp,
  Combat,
  createItem,
  mapGated,
  mvpMapId,
  pickBase,
  refineGoldMult,
  rollAffix,
  Rng,
  scheduledMvpMaps,
  unlockedMaps,
  type Effect,
} from '../src/index.js';
import { at, data, dummy, member, p0 } from './combatHelpers.js';
import { loadGameData } from './gameData.js';

const FROST_MAPS = ['frostfang_1', 'frostfang_2', 'frostfang_ossuary'] as const;
const NEW_MONSTERS = [
  'shaved_ice_sprite',
  'snowball_marmot',
  'icicle_bat',
  'frost_tangyuan',
  'glacier_crab',
  'rift_wolf_pup',
  'yeti_cub',
  'hoarfrost_shroom',
  'bone_windchime',
  'rimebone_thrall',
  'frostfang_lynx',
  'icespring_shaman',
  'yeti_brute',
  'ossuary_warden',
] as const;
const NEW_LEGENDARIES = ['icespring_pendant', 'giantbone_greatsword', 'frostking_hornbow'] as const;
const PARTY = ['blade_guard', 'arcanist', 'ranger'] as const;

const demo = loadGameData((files) => {
  (files['online.json'] as { content: { demo: boolean } }).content.demo = true;
});

function withBonus(classId: string, effects: readonly Effect[], level = 90): Combat {
  const ch = member(classId, level);
  ch.bonusEffects = [...effects];
  return new Combat(data, 7, 'frostfang_1', [ch], { waves: false });
}

function legendaryEffects(id: string): Effect[] {
  const leg = data.legendaries.get(id);
  if (leg === undefined) throw new Error(`no legendary ${id}`);
  return leg.effects;
}

/** A Lv 90 party that takes the king through every phase inside the challenge time. */
function geared(): ReturnType<typeof member>[] {
  return PARTY.map((id) => {
    const ch = member(id, 90);
    ch.bonusEffects = [{ kind: 'stat', stat: 'damageBonus', op: 'add', value: 3 }];
    return ch;
  });
}

describe('M25 data', () => {
  it('three frostfang maps chain from skylibrary_vault over Lv 75–90', () => {
    const chain = FROST_MAPS.map((id) => data.maps.get(id));
    expect(chain.map((m) => m?.unlockAfter)).toEqual([
      'skylibrary_vault',
      'frostfang_1',
      'frostfang_2',
    ]);
    expect(chain.map((m) => m?.levelRange)).toEqual([
      [75, 80],
      [80, 85],
      [85, 90],
    ]);
    for (const m of chain) expect(m?.regionId).toBe('frostfang');
    const ossuary = data.maps.get('frostfang_ossuary');
    expect(ossuary?.bossId).toBe('ossuary_warden');
    expect(ossuary?.mvpId).toBe('hrimthurs_king');
  });

  it('14 new monsters (11 normal, 2 elite, 1 boss) with cards, all spawned or the boss', () => {
    const tiers = NEW_MONSTERS.map((id) => data.monsters.get(id)?.tier);
    expect(tiers.filter((t) => t === 'normal')).toHaveLength(11);
    expect(tiers.filter((t) => t === 'elite')).toHaveLength(2);
    expect(tiers.filter((t) => t === 'boss')).toHaveLength(1);
    const spawned = new Set(
      FROST_MAPS.flatMap((id) => data.maps.get(id)?.spawns.map((s) => s.monsterId) ?? []),
    );
    for (const id of NEW_MONSTERS) {
      const m = data.monsters.get(id);
      expect(m?.level, id).toBeGreaterThan(75);
      expect(m?.level, id).toBeLessThan(90);
      expect(data.cards.get(`${id}_card`), id).toBeDefined();
      if (m?.tier === 'normal') expect(m.dropTableId, id).toBe('frostfang_normal');
      if (m?.tier !== 'boss') expect(spawned.has(id), id).toBe(true);
    }
  });

  it('divers: four fast region 6 monsters charge the back row hard enough that a front line matters', () => {
    const divers = NEW_MONSTERS.filter((id) => data.monsters.get(id)?.dive !== undefined);
    expect(divers).toEqual(['icicle_bat', 'rift_wolf_pup', 'frostfang_lynx', 'yeti_brute']);
    for (const id of divers) {
      const m = data.monsters.get(id);
      expect(m?.behavior, id).toBe('aggressive');
      expect(['normal', 'elite']).toContain(m?.tier);
      expect(m?.dive?.chance ?? 0, id).toBeLessThanOrEqual(0.5);
      // region 6 dives hit harder than regions 4-5 (5): back-liners of a party without a
      // front line must die 1-5 times an hour (docs/balance/m25-region6.md)
      expect(m?.dive?.damageMul, id).toBe(id === 'rift_wolf_pup' ? 9 : 8);
      expect(m?.dive?.triggerRange, id).toBe(7);
    }
    expect(data.monsters.get('rift_wolf_pup')?.dive?.target).toBe('caster');
    // the king's summoned thralls never dive (MVP fights keep their M23 rule)
    expect(data.monsters.get('rimebone_thrall')?.dive).toBeUndefined();
  });

  it('hrimthurs_king is no longer a shell (Lv 90) and the region page lists every card', () => {
    const king = data.monsters.get('hrimthurs_king');
    expect(king?.shell).toBeUndefined();
    expect(king?.level).toBe(90);
    expect(king?.abilities?.length).toBeGreaterThan(0);
    const region = data.regions.get('frostfang');
    expect(region?.levelRange).toEqual([75, 90]);
    expect(region?.mvp).toBe(true);
    expect(region?.releaseGate).toBe('post_demo');
    const page = region?.cardPage?.cards ?? [];
    expect(page).toHaveLength(15);
    for (const id of [...NEW_MONSTERS, 'hrimthurs_king']) expect(page).toContain(`${id}_card`);
    expect(region?.cardPage?.bonus?.length ?? 0).toBeGreaterThan(0);
  });

  it('three legendaries: frostfang region, the boss and the MVP', () => {
    const src = NEW_LEGENDARIES.map((id) => data.legendaries.get(id)?.sources);
    expect(src).toEqual([
      { regions: ['frostfang'] },
      { monsters: ['ossuary_warden'] },
      { monsters: ['hrimthurs_king'] },
    ]);
  });
});

describe('map unlocking into region 6', () => {
  it('opens frostfang one map at a time from skylibrary_vault as the level rises', () => {
    const lv74 = unlockedMaps(data, ['wheatfield_1'], 74);
    expect(lv74).toContain('skylibrary_vault');
    expect(lv74).not.toContain('frostfang_1');
    const lv75 = unlockedMaps(data, lv74, 75);
    expect(lv75).toContain('frostfang_1');
    expect(lv75).not.toContain('frostfang_2');
    expect(unlockedMaps(data, lv75, 84)).not.toContain('frostfang_ossuary');
    expect(unlockedMaps(data, lv75, 85)).toEqual(expect.arrayContaining([...FROST_MAPS]));
    expect(unlockedMaps(data, ['wheatfield_1'], 90)).toEqual([...data.maps.keys()]);
  });

  it('the demo build never opens frostfang and refuses to enter it (map_gated)', () => {
    for (const id of FROST_MAPS) {
      expect(mapGated(data, id)).toBe(false);
      expect(mapGated(demo, id)).toBe(true);
    }
    const open = unlockedMaps(demo, ['wheatfield_1'], 90);
    for (const id of FROST_MAPS) expect(open).not.toContain(id);
    expect(canEnterMap(demo, [...FROST_MAPS], 'frostfang_1')).toBe('map_gated');
    expect(canEnterMap(data, [...FROST_MAPS], 'frostfang_1')).toBeNull();
    expect(canEnterMap(data, ['skylibrary_vault'], 'frostfang_1')).toBe('map_locked');
  });
});

describe('MVP scheduling and hrimthurs_king', () => {
  it('schedules six MVP maps; the demo build leaves the king out', () => {
    expect([...scheduledMvpMaps(data)]).toEqual([
      ['wheatfield_cellar', 'great_mochi'],
      ['mossgrove_hollow', 'ancient_mossking'],
      ['redsand_nest', 'sand_whale_saha'],
      ['fogharbor_temple', 'abyssal_angler'],
      ['skylibrary_vault', 'nameless_codex'],
      ['frostfang_ossuary', 'hrimthurs_king'],
    ]);
    expect([...scheduledMvpMaps(demo).keys()]).toEqual(['wheatfield_cellar', 'mossgrove_hollow']);
    expect(mvpMapId(data, 'hrimthurs_king')).toBe('frostfang_ossuary');
  });

  it('frost toll: every stomp adds a freeze stack to the whole party, the third freezes it', () => {
    const party = PARTY.map((id) => member(id, 90));
    const c = new Combat(data, 5, 'frostfang_ossuary', party, { waves: false });
    c.spawn('hrimthurs_king', 39);
    for (const m of c.party) m.disabledFor = 1e9;
    c.runSeconds(1.1);
    for (const m of c.party) expect(m.statuses.get('freeze')?.stacks, 'stomp 1').toBe(1);
    // (a tick trigger's cooldown runs out on the combat second after it: 1, 10, 19, ... s)
    c.runSeconds(9);
    for (const m of c.party) expect(m.statuses.get('freeze')?.stacks, 'stomp 2').toBe(2);
    for (const m of c.party) m.disabledFor = 0;
    c.runSeconds(9);
    // the third stack froze everyone: stacks back to 0, nobody acts for the freeze time
    for (const m of c.party) {
      expect(m.statuses.get('freeze')?.stacks, 'stomp 3').toBe(0);
      expect(m.disabledFor).toBeGreaterThan(0);
    }
  });

  it('phases: thralls rise and glacial wrath stuns the party at 66%, wrath again at 33%', () => {
    const party = PARTY.map((id) => member(id, 90));
    const c = new Combat(data, 5, 'frostfang_ossuary', party, { waves: false });
    const king = c.spawn('hrimthurs_king', 12);
    const before = c.monsters.length;
    c.applyDamage(p0(c), king, king.maxHp() * 0.36, 'none', 1);
    const adds = c.monsters.filter((m) => m.isSummon && m.recordId === 'rimebone_thrall');
    expect(adds.length).toBe(2);
    expect(c.monsters.length).toBe(before + 2);
    for (const m of c.party) expect(m.disabledFor).toBeGreaterThanOrEqual(4.9);
    for (const m of c.party) m.disabledFor = 0;
    c.applyDamage(p0(c), king, king.maxHp() * 0.1, 'none', 1);
    for (const m of c.party) expect(m.disabledFor).toBe(0);
    c.applyDamage(p0(c), king, king.maxHp() * 0.23, 'none', 1);
    for (const m of c.party) expect(m.disabledFor).toBeGreaterThanOrEqual(4.9);
  });

  it('a challenge runs to an end with a Lv 90 party (pure, seeded)', () => {
    const party = PARTY.map((id) => member(id, 90));
    const a = challengeMvp(data, { party, mvpId: 'hrimthurs_king', seed: 11, pity: 0 });
    const b = challengeMvp(data, { party, mvpId: 'hrimthurs_king', seed: 11, pity: 0 });
    expect(a.seconds).toBeGreaterThan(0);
    expect(a.damage).toBe(b.damage);
    expect(a.script.length).toBeGreaterThan(0);
  });

  it('the challenge script carries the stomp / blizzard / bone / wrath cues (display only)', () => {
    const party = geared();
    const r = challengeMvp(data, { party, mvpId: 'hrimthurs_king', seed: 11, pity: 0 });
    const cues = r.script.filter((e) => e.kind === 'ability');
    for (const e of cues) expect(e.monsterId).toBe('hrimthurs_king');
    expect(new Set(cues.map((e) => e.fx))).toEqual(
      new Set(['frost_stomp', 'blizzard', 'bone_rise', 'glacial_wrath']),
    );
    // the stomp cue carries the party's toll: 1, 2, then the freeze (3 stacks, 1 s)
    const stomps = cues.filter((e) => e.fx === 'frost_stomp');
    expect(stomps.length).toBeGreaterThanOrEqual(3);
    expect(stomps.slice(0, 3).map((e) => [e.status, e.stacks, e.durationMs])).toEqual([
      ['freeze', 1, 30000],
      ['freeze', 2, 30000],
      ['freeze', 3, 1000],
    ]);
    // the bone cue names its summons, their number and lifetime (from monsters.json)
    const bone = cues.find((e) => e.fx === 'bone_rise');
    expect(bone).toMatchObject({ summonId: 'rimebone_thrall', count: 2, durationMs: 40000 });
    const wrath = cues.filter((e) => e.fx === 'glacial_wrath');
    expect(wrath.map((e) => e.durationMs)).toEqual([5000, 5000]);
    for (const e of cues.filter((x) => x.fx !== 'frost_stomp')) expect(e.stacks).toBeUndefined();
    const plain = loadGameData((files) => {
      for (const m of files['monsters.json'] as { abilities?: Record<string, unknown>[] }[])
        for (const a of m.abilities ?? []) delete a['fx'];
    });
    const q = challengeMvp(plain, { party, mvpId: 'hrimthurs_king', seed: 11, pity: 0 });
    expect(q.damage).toBe(r.damage);
    expect(q.seconds).toBe(r.seconds);
    expect(q.script.some((e) => e.kind === 'ability')).toBe(false);
  });

  it('older MVP cues carry no stacks (their scripts are unchanged)', () => {
    const party = PARTY.map((id) => {
      const ch = member(id, 75);
      ch.bonusEffects = [{ kind: 'stat', stat: 'damageBonus', op: 'add', value: 3 }];
      return ch;
    });
    for (const mvpId of ['abyssal_angler', 'nameless_codex', 'sand_whale_saha']) {
      const r = challengeMvp(data, { party, mvpId, seed: 3, pity: 0 });
      for (const e of r.script) expect(e.stacks, mvpId).toBeUndefined();
    }
  });
});

describe('region 6 legendaries', () => {
  it('icespring_pendant: being struck may raise an ice shell (a max-hp shield)', () => {
    const c = withBonus('blade_guard', legendaryEffects('icespring_pendant'));
    const p = p0(c);
    p.stats['flee'] = 0;
    const m = c.spawn('snowball_marmot', 1);
    m.disabledFor = 1e9;
    m.stats['hit'] = 1e4;
    let tries = 0;
    while (p.shield <= 0 && tries < 400) {
      c.deal(m, p, { mult: 0.01, dtype: 'physical', element: 'none' });
      p.hp = p.maxHp();
      tries += 1;
    }
    expect(p.shield).toBeGreaterThan(0);
    expect(p.shield).toBeLessThanOrEqual(p.maxHp() * 0.1 + 1e-6);
  });

  it('giantbone_greatsword: hits may shake loose icicles that hit the targets nearby', () => {
    const c = withBonus('blade_guard', legendaryEffects('giantbone_greatsword'));
    const p = p0(c);
    p.stats['hit'] = 1e4;
    const a = dummy(c, 10);
    const b = dummy(c, 10.5);
    let tries = 0;
    while (b.hp >= b.maxHp() && tries < 200) {
      c.deal(p, a, { mult: 1, dtype: 'physical', element: 'none' });
      c.runSeconds(3.1);
      tries += 1;
    }
    expect(b.hp).toBeLessThan(b.maxHp());
  });

  it('frostking_hornbow: every 4th hit looses an extra ice arrow', () => {
    const c = withBonus('blade_guard', legendaryEffects('frostking_hornbow'));
    const p = p0(c);
    p.stats['hit'] = 1e4;
    p.disabledFor = 1e9;
    const a = dummy(c, 10);
    c.drainEvents();
    const iceHits = (): number =>
      c
        .drainEvents()
        .filter((e) => (e.type === 'hit' || e.type === 'crit') && e['element'] === 'ice').length;
    const counts: number[] = [];
    for (let i = 0; i < 8; i++) {
      c.deal(p, a, { mult: 1, dtype: 'physical', element: 'none' });
      counts.push(iceHits());
    }
    expect(counts).toEqual([0, 0, 0, 1, 0, 0, 0, 1]);
  });

  it('drop on their sources at their base level (bases past ilvl 75 for the boss / MVP)', () => {
    const rng = new Rng(3);
    for (const id of NEW_LEGENDARIES) {
      const leg = data.legendaries.get(id);
      const base = data.items.get(leg?.baseId ?? '');
      const it = createItem(data, rng, leg?.baseId ?? '', 'legendary', base?.minIlvl ?? 1, id);
      expect(it.legendaryId).toBe(id);
    }
    const lvl = (m: string): number => data.monsters.get(m)?.level ?? 0;
    const baseOf = (id: string): number =>
      data.items.get(data.legendaries.get(id)?.baseId ?? '')?.minIlvl ?? 999;
    expect(baseOf('icespring_pendant')).toBeLessThanOrEqual(76);
    expect(baseOf('giantbone_greatsword')).toBeGreaterThan(75);
    expect(baseOf('giantbone_greatsword')).toBeLessThanOrEqual(lvl('ossuary_warden'));
    expect(baseOf('frostking_hornbow')).toBeGreaterThan(75);
    expect(baseOf('frostking_hornbow')).toBeLessThanOrEqual(lvl('hrimthurs_king'));
  });
});

describe('ilvl 76–90 bases, the minIlvl 80 / 90 affix tiers and refine cost', () => {
  it('weapons reach ilvl 90; offhands and armor get 84; jewelry gets 90', () => {
    for (const w of ['sword', 'staff', 'bow']) {
      const atks = [75, 80, 85, 90].map((lv) => {
        const b = data.items.get(`${w}_${lv}`);
        expect(b?.minIlvl, `${w}_${lv}`).toBe(lv);
        return (b?.atk ?? 0) + (b?.matk ?? 0);
      });
      for (let i = 1; i < atks.length; i++) expect(at(atks, i)).toBeGreaterThan(at(atks, i - 1));
    }
    for (const s of ['shield', 'orb', 'quiver', 'head', 'body', 'gloves', 'boots', 'belt']) {
      const b72 = data.items.get(`${s}_72`);
      const b84 = data.items.get(`${s}_84`);
      expect(b84?.minIlvl, s).toBe(84);
      const power = (b: typeof b72): number => (b?.def ?? 0) + (b?.atk ?? 0) + (b?.matk ?? 0);
      expect(power(b84), s).toBeGreaterThan(power(b72));
    }
    for (const s of ['amulet', 'ring']) expect(data.items.get(`${s}_90`)?.minIlvl, s).toBe(90);
  });

  it('a Lv 88 drop picks a base near its ilvl; a Lv 75 drop never an ilvl 80+ one', () => {
    const rng = new Rng(8);
    for (let i = 0; i < 200; i++) {
      expect(data.items.get(pickBase(data, rng, 88))?.minIlvl ?? 0).toBeGreaterThanOrEqual(75);
      expect(data.items.get(pickBase(data, rng, 75))?.minIlvl ?? 99).toBeLessThanOrEqual(75);
    }
  });

  it('every affix has minIlvl 80 and 90 tiers above the 70 one; ilvl 82 / 90 roll them', () => {
    for (const [id, a] of data.affixes) {
      expect(
        a.tiers.map((t) => t.minIlvl),
        id,
      ).toEqual([1, 10, 20, 30, 40, 50, 60, 70, 80, 90]);
      for (const i of [8, 9]) {
        const prev = at(a.tiers, i - 1);
        const cur = at(a.tiers, i);
        expect(cur.min, id).toBe(prev.max);
        expect(cur.max, id).toBeGreaterThan(prev.max);
      }
    }
    const rng = new Rng(21);
    for (let i = 0; i < 200; i++) {
      expect(rollAffix(data, rng, 'ring', 75, [])?.tier).toBe(7);
      expect(rollAffix(data, rng, 'ring', 82, [])?.tier).toBe(8);
      expect(rollAffix(data, rng, 'ring', 90, [])?.tier).toBe(9);
    }
  });

  it('refine gold has an ilvl 76+ band and leaves ilvl 75 alone', () => {
    expect(refineGoldMult(data.loot, 60)).toBe(2);
    expect(refineGoldMult(data.loot, 75)).toBe(2.5);
    expect(refineGoldMult(data.loot, 76)).toBeGreaterThan(2.5);
    expect(refineGoldMult(data.loot, 90)).toBe(refineGoldMult(data.loot, 76));
  });
});
