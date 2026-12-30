// M21: region 4 (fogharbor). Map unlock chain from redsand_nest into the region, content
// gating (online.content.demo + regions.releaseGate), the fourth MVP (abyssal_angler: map,
// scheduling list, abilities and display cues, a challenge), the region's legendaries,
// ilvl 48–60 bases and the minIlvl 50 affix tier.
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
import { at, data, dummy, member, p0, reactions } from './combatHelpers.js';
import { loadGameData } from './gameData.js';

const FOG_MAPS = ['fogharbor_1', 'fogharbor_2', 'fogharbor_temple'] as const;
const NEW_MONSTERS = [
  'chestnut_urchin',
  'coral_teacup_sprite',
  'kelp_noodle_eel',
  'paper_lantern_jelly',
  'castanet_clam',
  'netfloat_puffer',
  'foghorn_toad',
  'salted_fish_ghost',
  'powder_keg_imp',
  'inkstone_squid',
  'tide_stone_lion',
  'ropeknot_bosun',
  'coral_shrine_keeper',
  'fogbreath_clam',
] as const;
const NEW_LEGENDARIES = ['harbor_fog_mantle', 'mirage_pearl_staff', 'lure_lantern_blade'] as const;
const PARTY = ['blade_guard', 'arcanist', 'ranger'] as const;

const demo = loadGameData((files) => {
  (files['online.json'] as { content: { demo: boolean } }).content.demo = true;
});

function withBonus(classId: string, effects: readonly Effect[], level = 60): Combat {
  const ch = member(classId, level);
  ch.bonusEffects = [...effects];
  return new Combat(data, 7, 'fogharbor_1', [ch], { waves: false });
}

function legendaryEffects(id: string): Effect[] {
  const leg = data.legendaries.get(id);
  if (leg === undefined) throw new Error(`no legendary ${id}`);
  return leg.effects;
}

describe('M21 data', () => {
  it('three fogharbor maps chain from redsand_nest over Lv 45–60', () => {
    const chain = FOG_MAPS.map((id) => data.maps.get(id));
    expect(chain.map((m) => m?.unlockAfter)).toEqual([
      'redsand_nest',
      'fogharbor_1',
      'fogharbor_2',
    ]);
    expect(chain.map((m) => m?.levelRange)).toEqual([
      [45, 50],
      [50, 55],
      [55, 60],
    ]);
    for (const m of chain) expect(m?.regionId).toBe('fogharbor');
    const temple = data.maps.get('fogharbor_temple');
    expect(temple?.bossId).toBe('fogbreath_clam');
    expect(temple?.mvpId).toBe('abyssal_angler');
  });

  it('14 new monsters (11 normal, 2 elite, 1 boss) with cards, all spawned or the boss', () => {
    const tiers = NEW_MONSTERS.map((id) => data.monsters.get(id)?.tier);
    expect(tiers.filter((t) => t === 'normal')).toHaveLength(11);
    expect(tiers.filter((t) => t === 'elite')).toHaveLength(2);
    expect(tiers.filter((t) => t === 'boss')).toHaveLength(1);
    const spawned = new Set(
      FOG_MAPS.flatMap((id) => data.maps.get(id)?.spawns.map((s) => s.monsterId) ?? []),
    );
    for (const id of NEW_MONSTERS) {
      const m = data.monsters.get(id);
      expect(m?.level, id).toBeGreaterThan(45);
      expect(m?.level, id).toBeLessThan(60);
      expect(data.cards.get(`${id}_card`), id).toBeDefined();
      if (m?.tier === 'normal') expect(m.dropTableId, id).toBe('fogharbor_normal');
      if (m?.tier !== 'boss') expect(spawned.has(id), id).toBe(true);
    }
  });

  it('abyssal_angler is no longer a shell and the region page lists every fogharbor card', () => {
    const angler = data.monsters.get('abyssal_angler');
    expect(angler?.shell).toBeUndefined();
    expect(angler?.level).toBe(60);
    expect(angler?.abilities?.length).toBeGreaterThan(0);
    const region = data.regions.get('fogharbor');
    expect(region?.mvp).toBe(true);
    expect(region?.releaseGate).toBe('post_demo');
    const page = region?.cardPage?.cards ?? [];
    expect(page).toHaveLength(15);
    for (const id of [...NEW_MONSTERS, 'abyssal_angler']) expect(page).toContain(`${id}_card`);
    expect(region?.cardPage?.bonus?.length ?? 0).toBeGreaterThan(0);
  });

  it('three legendaries: fogharbor region, the boss and the MVP', () => {
    const src = NEW_LEGENDARIES.map((id) => data.legendaries.get(id)?.sources);
    expect(src).toEqual([
      { regions: ['fogharbor'] },
      { monsters: ['fogbreath_clam'] },
      { monsters: ['abyssal_angler'] },
    ]);
  });
});

describe('map unlocking into region 4', () => {
  it('opens fogharbor one map at a time from redsand_nest as the level rises', () => {
    const lv44 = unlockedMaps(data, ['wheatfield_1'], 44);
    expect(lv44).toContain('redsand_nest');
    expect(lv44).not.toContain('fogharbor_1');
    const lv45 = unlockedMaps(data, lv44, 45);
    expect(lv45).toContain('fogharbor_1');
    expect(lv45).not.toContain('fogharbor_2');
    expect(unlockedMaps(data, lv45, 54)).not.toContain('fogharbor_temple');
    expect(unlockedMaps(data, lv45, 55)).toEqual(expect.arrayContaining([...FOG_MAPS]));
    // (M22 adds region 5 after it: see region5.test.ts)
    expect(unlockedMaps(data, ['wheatfield_1'], 60)).toEqual(
      [...data.maps.values()].filter((m) => m.levelRange[0] <= 60).map((m) => m.id),
    );
  });

  it('the demo build never opens fogharbor and refuses to enter it (map_gated)', () => {
    for (const id of FOG_MAPS) {
      expect(mapGated(data, id)).toBe(false);
      expect(mapGated(demo, id)).toBe(true);
    }
    const open = unlockedMaps(demo, ['wheatfield_1'], 60);
    for (const id of FOG_MAPS) expect(open).not.toContain(id);
    expect(canEnterMap(demo, [...FOG_MAPS], 'fogharbor_1')).toBe('map_gated');
    expect(canEnterMap(data, [...FOG_MAPS], 'fogharbor_1')).toBeNull();
    expect(canEnterMap(data, ['redsand_nest'], 'fogharbor_1')).toBe('map_locked');
  });
});

describe('MVP scheduling and abyssal_angler', () => {
  it('schedules four MVP maps; the demo build leaves the angler out', () => {
    // (M22 adds a fifth after it: see region5.test.ts)
    expect([...scheduledMvpMaps(data)].slice(0, 4)).toEqual([
      ['wheatfield_cellar', 'great_mochi'],
      ['mossgrove_hollow', 'ancient_mossking'],
      ['redsand_nest', 'sand_whale_saha'],
      ['fogharbor_temple', 'abyssal_angler'],
    ]);
    expect([...scheduledMvpMaps(demo).keys()]).toEqual(['wheatfield_cellar', 'mossgrove_hollow']);
    expect(mvpMapId(data, 'abyssal_angler')).toBe('fogharbor_temple');
  });

  it("the lure lantern shocks the whole party; the angler's water bites then conduct", () => {
    const party = PARTY.map((id) => member(id, 60));
    const far = new Combat(data, 5, 'fogharbor_temple', party, { waves: false });
    far.spawn('abyssal_angler', 39);
    // tick triggers run once per combat second; far away nobody is struck yet
    far.runSeconds(1.1);
    for (const m of far.party) expect(m.hasStatus('shock'), m.character?.classId).toBe(true);
    // water hits on a shocked member set off conduct (GDD 5.4) on the members next to it
    const c = new Combat(data, 5, 'fogharbor_temple', party, { waves: false });
    const angler = c.spawn('abyssal_angler', 12);
    c.runSeconds(20);
    expect(reactions(c, 'conduct')).toBeGreaterThan(0);
    expect(angler.alive).toBe(true);
  });

  it('at half hp the lantern goes dark: lantern jellies come and the party is cursed', () => {
    const party = PARTY.map((id) => member(id, 60));
    const c = new Combat(data, 5, 'fogharbor_temple', party, { waves: false });
    const angler = c.spawn('abyssal_angler', 12);
    const before = c.monsters.length;
    c.applyDamage(p0(c), angler, angler.maxHp() * 0.55, 'none', 1);
    const adds = c.monsters.filter((m) => m.isSummon && m.recordId === 'paper_lantern_jelly');
    expect(adds.length).toBe(3);
    expect(c.monsters.length).toBe(before + 3);
    for (const m of c.party) expect(m.hasStatus('curse')).toBe(true);
  });

  it('a challenge runs to an end with a Lv 60 party (pure, seeded)', () => {
    const party = PARTY.map((id) => member(id, 60));
    const a = challengeMvp(data, { party, mvpId: 'abyssal_angler', seed: 11, pity: 0 });
    const b = challengeMvp(data, { party, mvpId: 'abyssal_angler', seed: 11, pity: 0 });
    expect(a.seconds).toBeGreaterThan(0);
    expect(a.damage).toBe(b.damage);
    expect(a.script.length).toBeGreaterThan(0);
  });

  it('the challenge script carries the lure, tide and lights-out cues (display only)', () => {
    const party = PARTY.map((id) => member(id, 60));
    const r = challengeMvp(data, { party, mvpId: 'abyssal_angler', seed: 11, pity: 0 });
    const cues = r.script.filter((e) => e.kind === 'ability');
    for (const e of cues) expect(e.monsterId).toBe('abyssal_angler');
    expect(new Set(cues.map((e) => e.fx))).toEqual(new Set(['lure', 'abyss_tide', 'lights_out']));
    // the lights-out cue names its summons, their number and lifetime (from monsters.json)
    const dark = cues.find((e) => e.fx === 'lights_out');
    expect(dark).toMatchObject({ summonId: 'paper_lantern_jelly', count: 3, durationMs: 30000 });
    for (const e of cues.filter((c) => c.fx !== 'lights_out')) expect(e.summonId).toBeUndefined();
    const plain = loadGameData((files) => {
      for (const m of files['monsters.json'] as { abilities?: Record<string, unknown>[] }[])
        for (const a of m.abilities ?? []) delete a['fx'];
    });
    const q = challengeMvp(plain, { party, mvpId: 'abyssal_angler', seed: 11, pity: 0 });
    expect(q.damage).toBe(r.damage);
    expect(q.seconds).toBe(r.seconds);
    expect(q.script.some((e) => e.kind === 'ability')).toBe(false);
  });
});

describe('region 4 legendaries', () => {
  it('harbor_fog_mantle: a timed fog shield every 10 s', () => {
    const c = withBonus('ranger', legendaryEffects('harbor_fog_mantle'));
    const p = p0(c);
    p.disabledFor = 1e9;
    c.runSeconds(1.1);
    expect(p.shield).toBeCloseTo(p.maxHp() * 0.12, 3);
    c.runSeconds(5);
    expect(p.shield).toBe(0);
    c.runSeconds(6);
    expect(p.shield).toBeGreaterThan(0);
  });

  it('mirage_pearl_staff: hits may soak the target area; wet enemies take more damage', () => {
    const c = withBonus('arcanist', legendaryEffects('mirage_pearl_staff'));
    const p = p0(c);
    p.stats['critChance'] = 0;
    p.stats['magicCrit'] = 0;
    const a = dummy(c, 10);
    const b = dummy(c, 11);
    const dry = dummy(c, 30);
    let tries = 0;
    while (!b.hasStatus('wet') && tries < 200) {
      c.deal(p, a, { mult: 1, dtype: 'magic', element: 'none' });
      c.runSeconds(2.1);
      tries += 1;
    }
    expect(b.hasStatus('wet')).toBe(true);
    expect(dry.hasStatus('wet')).toBe(false);
    const dryHit = c.deal(p, dry, { mult: 1, dtype: 'magic', element: 'none' });
    const wetHit = c.deal(p, b, { mult: 1, dtype: 'magic', element: 'none' });
    // +30% vs wet, within the 0.95–1.05 damage variance
    expect(wetHit / dryHit).toBeGreaterThan(1.3 * (0.95 / 1.05));
  });

  it('lure_lantern_blade: every 4th hit shocks around the target', () => {
    const c = withBonus('blade_guard', legendaryEffects('lure_lantern_blade'));
    const p = p0(c);
    p.stats['hit'] = 1e4;
    const a = dummy(c, 10);
    const b = dummy(c, 11);
    for (let i = 0; i < 3; i++) c.deal(p, a, { mult: 1, dtype: 'physical', element: 'none' });
    expect(b.hasStatus('shock')).toBe(false);
    c.deal(p, a, { mult: 1, dtype: 'physical', element: 'none' });
    expect(b.hasStatus('shock')).toBe(true);
  });

  it('drop on their sources at their base level (bases past ilvl 45)', () => {
    const rng = new Rng(3);
    for (const id of NEW_LEGENDARIES) {
      const leg = data.legendaries.get(id);
      const base = data.items.get(leg?.baseId ?? '');
      const it = createItem(data, rng, leg?.baseId ?? '', 'legendary', base?.minIlvl ?? 1, id);
      expect(it.legendaryId).toBe(id);
      expect(base?.minIlvl).toBeGreaterThan(45);
    }
    // each source can actually reach its base: the boss is Lv 59, the angler Lv 60
    const lvl = (m: string): number => data.monsters.get(m)?.level ?? 0;
    expect(data.items.get('staff_55')?.minIlvl).toBeLessThanOrEqual(lvl('fogbreath_clam'));
    expect(data.items.get('sword_60')?.minIlvl).toBeLessThanOrEqual(lvl('abyssal_angler'));
  });
});

describe('ilvl 46–60 bases, the minIlvl 50 affix tier and refine cost', () => {
  it('weapons reach ilvl 60; offhands and armor get 48 / 60; jewelry gets 60', () => {
    for (const w of ['sword', 'staff', 'bow']) {
      const atks = [45, 50, 55, 60].map((lv) => {
        const b = data.items.get(`${w}_${lv}`);
        expect(b?.minIlvl, `${w}_${lv}`).toBe(lv);
        return (b?.atk ?? 0) + (b?.matk ?? 0);
      });
      for (let i = 1; i < atks.length; i++) expect(at(atks, i)).toBeGreaterThan(at(atks, i - 1));
    }
    for (const s of ['shield', 'orb', 'quiver', 'head', 'body', 'gloves', 'boots', 'belt']) {
      for (const lv of [48, 60]) expect(data.items.get(`${s}_${lv}`)?.minIlvl, s).toBe(lv);
    }
    for (const s of ['amulet', 'ring']) expect(data.items.get(`${s}_60`)?.minIlvl, s).toBe(60);
  });

  it('a Lv 58 drop picks a base near its ilvl', () => {
    const rng = new Rng(8);
    for (let i = 0; i < 200; i++) {
      const base = data.items.get(pickBase(data, rng, 58));
      expect(base?.minIlvl ?? 0).toBeGreaterThanOrEqual(48);
    }
  });

  it('every affix has a minIlvl 50 tier above the 40 one; ilvl 55 rolls it', () => {
    for (const [id, a] of data.affixes) {
      // (M22 adds minIlvl 60 / 70 tiers after it: see region5.test.ts)
      expect(
        a.tiers.slice(0, 6).map((t) => t.minIlvl),
        id,
      ).toEqual([1, 10, 20, 30, 40, 50]);
      const t40 = at(a.tiers, 4);
      const t50 = at(a.tiers, 5);
      expect(t50.min, id).toBe(t40.max);
      expect(t50.max, id).toBeGreaterThan(t40.max);
    }
    const rng = new Rng(21);
    for (let i = 0; i < 200; i++) {
      expect(rollAffix(data, rng, 'ring', 49, [])?.tier).toBe(4);
      expect(rollAffix(data, rng, 'ring', 55, [])?.tier).toBe(5);
    }
  });

  it('refine gold has an ilvl 46+ band and leaves ilvl 30 / 45 alone', () => {
    expect(refineGoldMult(data.loot, 30)).toBe(1);
    expect(refineGoldMult(data.loot, 45)).toBe(1.5);
    // M21 band: ilvl 46+ × 2 (region 4 drops), ilvl 31–45 keeps × 1.5
    expect(refineGoldMult(data.loot, 46)).toBe(2);
    expect(refineGoldMult(data.loot, 60)).toBe(2);
  });
});
