// M22: region 5 (skylibrary). Map unlock chain from fogharbor_temple into the region, content
// gating (online.content.demo + regions.releaseGate), the fifth MVP (nameless_codex: map,
// scheduling list, abilities and display cues, a challenge), the region's legendaries,
// ilvl 65–75 bases, the minIlvl 60 / 70 affix tiers and the ilvl 61+ refine band.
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
  type Combatant,
  type Effect,
} from '../src/index.js';
import { at, data, dummy, member, p0 } from './combatHelpers.js';
import { loadGameData } from './gameData.js';

const SKY_MAPS = ['skylibrary_1', 'skylibrary_2', 'skylibrary_vault'] as const;
const NEW_MONSTERS = [
  'bookmark_moth',
  'origami_crane',
  'inkdrop_tadpole',
  'quill_hedgehog',
  'mooncake_paperweight',
  'rice_paper_ghost',
  'candlewick_imp',
  'seal_stamp_golem',
  'tea_stain_slime',
  'brushtail_fox',
  'scroll_silkworm',
  'abacus_clerk',
  'incense_scribe',
  'bookshelf_colossus',
] as const;
const NEW_LEGENDARIES = ['annotated_ring', 'bookmark_longbow', 'unwritten_tome'] as const;
const PARTY = ['blade_guard', 'arcanist', 'ranger'] as const;

const demo = loadGameData((files) => {
  (files['online.json'] as { content: { demo: boolean } }).content.demo = true;
});

function withBonus(classId: string, effects: readonly Effect[], level = 75): Combat {
  const ch = member(classId, level);
  ch.bonusEffects = [...effects];
  return new Combat(data, 7, 'skylibrary_1', [ch], { waves: false });
}

function legendaryEffects(id: string): Effect[] {
  const leg = data.legendaries.get(id);
  if (leg === undefined) throw new Error(`no legendary ${id}`);
  return leg.effects;
}

function pages(m: Combatant): number {
  return m.buffs.find((b) => b.source === 'codex_pages')?.stacks ?? 0;
}

describe('M22 data', () => {
  it('three skylibrary maps chain from fogharbor_temple over Lv 60–75', () => {
    const chain = SKY_MAPS.map((id) => data.maps.get(id));
    expect(chain.map((m) => m?.unlockAfter)).toEqual([
      'fogharbor_temple',
      'skylibrary_1',
      'skylibrary_2',
    ]);
    expect(chain.map((m) => m?.levelRange)).toEqual([
      [60, 65],
      [65, 70],
      [70, 75],
    ]);
    for (const m of chain) expect(m?.regionId).toBe('skylibrary');
    const vault = data.maps.get('skylibrary_vault');
    expect(vault?.bossId).toBe('bookshelf_colossus');
    expect(vault?.mvpId).toBe('nameless_codex');
  });

  it('14 new monsters (11 normal, 2 elite, 1 boss) with cards, all spawned or the boss', () => {
    const tiers = NEW_MONSTERS.map((id) => data.monsters.get(id)?.tier);
    expect(tiers.filter((t) => t === 'normal')).toHaveLength(11);
    expect(tiers.filter((t) => t === 'elite')).toHaveLength(2);
    expect(tiers.filter((t) => t === 'boss')).toHaveLength(1);
    const spawned = new Set(
      SKY_MAPS.flatMap((id) => data.maps.get(id)?.spawns.map((s) => s.monsterId) ?? []),
    );
    for (const id of NEW_MONSTERS) {
      const m = data.monsters.get(id);
      expect(m?.level, id).toBeGreaterThan(60);
      expect(m?.level, id).toBeLessThan(75);
      expect(data.cards.get(`${id}_card`), id).toBeDefined();
      if (m?.tier === 'normal') expect(m.dropTableId, id).toBe('skylibrary_normal');
      if (m?.tier !== 'boss') expect(spawned.has(id), id).toBe(true);
    }
  });

  it('nameless_codex is no longer a shell and the region page lists every skylibrary card', () => {
    const codex = data.monsters.get('nameless_codex');
    expect(codex?.shell).toBeUndefined();
    expect(codex?.level).toBe(75);
    expect(codex?.abilities?.length).toBeGreaterThan(0);
    const region = data.regions.get('skylibrary');
    expect(region?.mvp).toBe(true);
    expect(region?.releaseGate).toBe('post_demo');
    const page = region?.cardPage?.cards ?? [];
    expect(page).toHaveLength(15);
    for (const id of [...NEW_MONSTERS, 'nameless_codex']) expect(page).toContain(`${id}_card`);
    expect(region?.cardPage?.bonus?.length ?? 0).toBeGreaterThan(0);
  });

  it('three legendaries: skylibrary region, the boss and the MVP', () => {
    const src = NEW_LEGENDARIES.map((id) => data.legendaries.get(id)?.sources);
    expect(src).toEqual([
      { regions: ['skylibrary'] },
      { monsters: ['bookshelf_colossus'] },
      { monsters: ['nameless_codex'] },
    ]);
  });
});

describe('map unlocking into region 5', () => {
  it('opens skylibrary one map at a time from fogharbor_temple as the level rises', () => {
    const lv59 = unlockedMaps(data, ['wheatfield_1'], 59);
    expect(lv59).toContain('fogharbor_temple');
    expect(lv59).not.toContain('skylibrary_1');
    const lv60 = unlockedMaps(data, lv59, 60);
    expect(lv60).toContain('skylibrary_1');
    expect(lv60).not.toContain('skylibrary_2');
    expect(unlockedMaps(data, lv60, 69)).not.toContain('skylibrary_vault');
    expect(unlockedMaps(data, lv60, 70)).toEqual(expect.arrayContaining([...SKY_MAPS]));
    // (M25 adds region 6 after it: see region6.test.ts)
    expect(unlockedMaps(data, ['wheatfield_1'], 75)).toEqual(
      [...data.maps.values()].filter((m) => m.levelRange[0] <= 75).map((m) => m.id),
    );
  });

  it('the demo build never opens skylibrary and refuses to enter it (map_gated)', () => {
    for (const id of SKY_MAPS) {
      expect(mapGated(data, id)).toBe(false);
      expect(mapGated(demo, id)).toBe(true);
    }
    const open = unlockedMaps(demo, ['wheatfield_1'], 75);
    for (const id of SKY_MAPS) expect(open).not.toContain(id);
    expect(canEnterMap(demo, [...SKY_MAPS], 'skylibrary_1')).toBe('map_gated');
    expect(canEnterMap(data, [...SKY_MAPS], 'skylibrary_1')).toBeNull();
    expect(canEnterMap(data, ['fogharbor_temple'], 'skylibrary_1')).toBe('map_locked');
  });
});

describe('MVP scheduling and nameless_codex', () => {
  it('schedules five MVP maps; the demo build leaves the codex out', () => {
    // (M25 adds a sixth after it: see region6.test.ts)
    expect([...scheduledMvpMaps(data)].slice(0, 5)).toEqual([
      ['wheatfield_cellar', 'great_mochi'],
      ['mossgrove_hollow', 'ancient_mossking'],
      ['redsand_nest', 'sand_whale_saha'],
      ['fogharbor_temple', 'abyssal_angler'],
      ['skylibrary_vault', 'nameless_codex'],
    ]);
    expect([...scheduledMvpMaps(demo).keys()]).toEqual(['wheatfield_cellar', 'mossgrove_hollow']);
    expect(mvpMapId(data, 'nameless_codex')).toBe('skylibrary_vault');
  });

  it('turns a page every 10 s: its damage grows stack by stack up to six', () => {
    const party = PARTY.map((id) => member(id, 75));
    const c = new Combat(data, 5, 'skylibrary_vault', party, { waves: false });
    const codex = c.spawn('nameless_codex', 39);
    // nobody hits it (no fire burns a page): the pages pile up on the combat clock
    for (const m of c.party) m.disabledFor = 1e9;
    c.runSeconds(1.1);
    expect(pages(codex)).toBe(1);
    const one = codex.stat('damageBonus');
    // (a tick trigger's cooldown runs out on the combat second after it: 1, 12, 23, ... s)
    c.runSeconds(11);
    expect(pages(codex)).toBe(2);
    expect(codex.stat('damageBonus')).toBeGreaterThan(one);
    c.runSeconds(60);
    expect(pages(codex)).toBe(6);
  });

  it('fire tears the pages out: a fire hit may clear every stack at once', () => {
    const party = PARTY.map((id) => member(id, 75));
    const c = new Combat(data, 5, 'skylibrary_vault', party, { waves: false });
    const codex = c.spawn('nameless_codex', 39);
    codex.disabledFor = 1e9;
    for (const m of c.party) m.disabledFor = 1e9;
    c.runSeconds(34.1);
    expect(pages(codex)).toBe(4);
    // other elements never tear a page
    for (let i = 0; i < 40; i++) c.applyDamage(p0(c), codex, 1, 'water');
    expect(pages(codex)).toBe(4);
    let tries = 0;
    while (pages(codex) > 0 && tries < 200) {
      c.applyDamage(p0(c), codex, 1, 'fire');
      tries += 1;
    }
    expect(pages(codex)).toBe(0);
  });

  it('erases names: the whole party is marked (damage taken up) every 16 s', () => {
    const party = PARTY.map((id) => member(id, 75));
    const c = new Combat(data, 5, 'skylibrary_vault', party, { waves: false });
    c.spawn('nameless_codex', 39);
    c.runSeconds(1.1);
    for (const m of c.party) {
      expect(m.hasStatus('mark'), m.character?.classId).toBe(true);
      expect(m.statuses.get('mark')?.value ?? 0).toBeGreaterThan(0);
    }
  });

  it('at half hp the forbidden chapter opens: three bookmark moths come out', () => {
    const party = PARTY.map((id) => member(id, 75));
    const c = new Combat(data, 5, 'skylibrary_vault', party, { waves: false });
    const codex = c.spawn('nameless_codex', 12);
    const before = c.monsters.length;
    c.applyDamage(p0(c), codex, codex.maxHp() * 0.55, 'none', 1);
    const adds = c.monsters.filter((m) => m.isSummon && m.recordId === 'bookmark_moth');
    expect(adds.length).toBe(3);
    expect(c.monsters.length).toBe(before + 3);
  });

  it('a challenge runs to an end with a Lv 75 party (pure, seeded)', () => {
    const party = PARTY.map((id) => member(id, 75));
    const a = challengeMvp(data, { party, mvpId: 'nameless_codex', seed: 11, pity: 0 });
    const b = challengeMvp(data, { party, mvpId: 'nameless_codex', seed: 11, pity: 0 });
    expect(a.seconds).toBeGreaterThan(0);
    expect(a.damage).toBe(b.damage);
    expect(a.script.length).toBeGreaterThan(0);
  });

  it('the challenge script carries the page / erase / burn / chapter cues (display only)', () => {
    // a bare Lv 75 party never takes the ×2.8 book to half hp in 180 s: stand-in for gear
    const party = PARTY.map((id) => {
      const ch = member(id, 75);
      ch.bonusEffects = [{ kind: 'stat', stat: 'damageBonus', op: 'add', value: 3 }];
      return ch;
    });
    const r = challengeMvp(data, { party, mvpId: 'nameless_codex', seed: 11, pity: 0 });
    const cues = r.script.filter((e) => e.kind === 'ability');
    for (const e of cues) expect(e.monsterId).toBe('nameless_codex');
    // the arcanist's fireball burns pages in a normal fight
    expect(new Set(cues.map((e) => e.fx))).toEqual(
      new Set(['page_turn', 'erase_name', 'burn_pages', 'forbidden_chapter']),
    );
    const page = cues.find((e) => e.fx === 'page_turn');
    expect(page?.durationMs ?? 0).toBeGreaterThan(0);
    const erase = cues.find((e) => e.fx === 'erase_name');
    expect(erase?.durationMs).toBe(6000);
    // the chapter cue names its summons, their number and lifetime (from monsters.json)
    const chapter = cues.find((e) => e.fx === 'forbidden_chapter');
    expect(chapter).toMatchObject({ summonId: 'bookmark_moth', count: 3, durationMs: 30000 });
    for (const e of cues.filter((x) => x.fx !== 'forbidden_chapter')) {
      expect(e.summonId).toBeUndefined();
    }
    const plain = loadGameData((files) => {
      for (const m of files['monsters.json'] as { abilities?: Record<string, unknown>[] }[])
        for (const a of m.abilities ?? []) delete a['fx'];
    });
    const q = challengeMvp(plain, { party, mvpId: 'nameless_codex', seed: 11, pity: 0 });
    expect(q.damage).toBe(r.damage);
    expect(q.seconds).toBe(r.seconds);
    expect(q.script.some((e) => e.kind === 'ability')).toBe(false);
  });
});

describe('region 5 legendaries', () => {
  it('annotated_ring: a skill cast may annotate the margin, damage up for a while', () => {
    const c = withBonus('arcanist', legendaryEffects('annotated_ring'));
    const p = p0(c);
    const base = p.stat('damageBonus');
    dummy(c, 8);
    let tries = 0;
    while (p.stat('damageBonus') <= base && tries < 120) {
      c.runSeconds(0.5);
      tries += 1;
    }
    expect(p.stat('damageBonus')).toBeCloseTo(base + 0.15, 5);
  });

  it('bookmark_longbow: hits may mark the target (damage taken up)', () => {
    // (on a blade guard: the ranger's own skills mark too)
    const c = withBonus('blade_guard', legendaryEffects('bookmark_longbow'));
    const p = p0(c);
    p.stats['hit'] = 1e4;
    const a = dummy(c, 10);
    let tries = 0;
    while (!a.hasStatus('mark') && tries < 200) {
      c.deal(p, a, { mult: 1, dtype: 'physical', element: 'none' });
      c.runSeconds(3.1);
      tries += 1;
    }
    expect(a.hasStatus('mark')).toBe(true);
    expect(a.statuses.get('mark')?.value ?? 0).toBeCloseTo(0.15, 5);
  });

  it('unwritten_tome: every 10 s a blank page fills, matk up to five stacks', () => {
    const c = withBonus('arcanist', legendaryEffects('unwritten_tome'));
    const p = p0(c);
    p.disabledFor = 1e9;
    const before = p.stat('matk');
    c.runSeconds(1.1);
    const one = p.stat('matk');
    expect(one).toBeGreaterThan(before);
    c.runSeconds(60);
    const stacks = p.buffs.find((b) => b.source === 'unwritten_tome')?.stacks ?? 0;
    expect(stacks).toBe(5);
    expect(p.stat('matk')).toBeGreaterThan(one);
  });

  it('drop on their sources at their base level (bases past ilvl 60 for the boss / MVP)', () => {
    const rng = new Rng(3);
    for (const id of NEW_LEGENDARIES) {
      const leg = data.legendaries.get(id);
      const base = data.items.get(leg?.baseId ?? '');
      const it = createItem(data, rng, leg?.baseId ?? '', 'legendary', base?.minIlvl ?? 1, id);
      expect(it.legendaryId).toBe(id);
    }
    // the region one drops from Lv 61 monsters; the boss is Lv 74, the codex Lv 75
    const lvl = (m: string): number => data.monsters.get(m)?.level ?? 0;
    const baseOf = (id: string): number =>
      data.items.get(data.legendaries.get(id)?.baseId ?? '')?.minIlvl ?? 999;
    expect(baseOf('annotated_ring')).toBeLessThanOrEqual(61);
    expect(baseOf('bookmark_longbow')).toBeGreaterThan(60);
    expect(baseOf('bookmark_longbow')).toBeLessThanOrEqual(lvl('bookshelf_colossus'));
    expect(baseOf('unwritten_tome')).toBeGreaterThan(60);
    expect(baseOf('unwritten_tome')).toBeLessThanOrEqual(lvl('nameless_codex'));
  });
});

describe('ilvl 61–75 bases, the minIlvl 60 / 70 affix tiers and refine cost', () => {
  it('weapons reach ilvl 75; offhands and armor get 72; jewelry gets 75', () => {
    for (const w of ['sword', 'staff', 'bow']) {
      const atks = [60, 65, 70, 75].map((lv) => {
        const b = data.items.get(`${w}_${lv}`);
        expect(b?.minIlvl, `${w}_${lv}`).toBe(lv);
        return (b?.atk ?? 0) + (b?.matk ?? 0);
      });
      for (let i = 1; i < atks.length; i++) expect(at(atks, i)).toBeGreaterThan(at(atks, i - 1));
    }
    for (const s of ['shield', 'orb', 'quiver', 'head', 'body', 'gloves', 'boots', 'belt']) {
      const b60 = data.items.get(`${s}_60`);
      const b72 = data.items.get(`${s}_72`);
      expect(b72?.minIlvl, s).toBe(72);
      const power = (b: typeof b60): number => (b?.def ?? 0) + (b?.atk ?? 0) + (b?.matk ?? 0);
      expect(power(b72), s).toBeGreaterThan(power(b60));
    }
    for (const s of ['amulet', 'ring']) expect(data.items.get(`${s}_75`)?.minIlvl, s).toBe(75);
  });

  it('a Lv 73 drop picks a base near its ilvl', () => {
    const rng = new Rng(8);
    for (let i = 0; i < 200; i++) {
      const base = data.items.get(pickBase(data, rng, 73));
      expect(base?.minIlvl ?? 0).toBeGreaterThanOrEqual(60);
    }
  });

  it('every affix has minIlvl 60 and 70 tiers above the 50 one; ilvl 65 / 72 roll them', () => {
    for (const [id, a] of data.affixes) {
      // (M25 adds minIlvl 80 / 90 tiers after it: see region6.test.ts)
      expect(
        a.tiers.slice(0, 8).map((t) => t.minIlvl),
        id,
      ).toEqual([1, 10, 20, 30, 40, 50, 60, 70]);
      for (const i of [6, 7]) {
        const prev = at(a.tiers, i - 1);
        const cur = at(a.tiers, i);
        expect(cur.min, id).toBe(prev.max);
        expect(cur.max, id).toBeGreaterThan(prev.max);
      }
    }
    const rng = new Rng(21);
    for (let i = 0; i < 200; i++) {
      expect(rollAffix(data, rng, 'ring', 59, [])?.tier).toBe(5);
      expect(rollAffix(data, rng, 'ring', 65, [])?.tier).toBe(6);
      expect(rollAffix(data, rng, 'ring', 72, [])?.tier).toBe(7);
    }
  });

  it('refine gold has an ilvl 61+ band and leaves ilvl 45 / 60 alone', () => {
    expect(refineGoldMult(data.loot, 30)).toBe(1);
    expect(refineGoldMult(data.loot, 45)).toBe(1.5);
    expect(refineGoldMult(data.loot, 60)).toBe(2);
    // M22 band: ilvl 61+ (region 5 drops)
    expect(refineGoldMult(data.loot, 61)).toBeGreaterThan(2);
    expect(refineGoldMult(data.loot, 75)).toBe(refineGoldMult(data.loot, 61));
  });
});
