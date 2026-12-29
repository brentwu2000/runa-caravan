// ROADMAP M7: /party/equip | stats | skills | class-change (success and failure cases),
// settle-before-change, idempotent replay, and "after equip the next settle uses the new
// efficiency".
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadoutHash, type Character, type Efficiency } from '@rune/core';
import { loadIdleState } from '../../src/services/player.js';
import { grant } from './fixtures.js';
import { call, createTestApp, errorCode, guest, type Session, type TestApp } from './helpers.js';

interface Member {
  id: string;
  classId: string;
  level: number;
  allocated: Record<string, number>;
  skills: Record<string, number>;
  skillRunes: Record<string, string[]>;
  autoCast: string[];
  skillBar: string[];
  equipment: { id: string; slot: string; baseId: string }[];
}
interface Me {
  player: { stateVersion: number; gold: number; autoBuild: boolean; runes: Record<string, number> };
  party: Member[];
  bag: { id: string; baseId: string }[];
}

let t: TestApp;
/** Levelled past the class-change level (shared by the class / skill tests). */
let vet: Session;

beforeAll(async () => {
  t = await createTestApp({ mergeMs: 100 });
  vet = await guest(t);
  // keep the veteran's bag small while levelling (the default filter keeps magic and up)
  const f = await call(t, vet, 'PUT', '/v1/items/filter', {
    rules: [{ when: { maxRarity: 'rare' }, action: 'salvage' }],
  });
  expect(f.statusCode, f.body).toBe(200);
  for (let i = 0; i < 8 && (await me(vet)).party.some((c) => c.level < 10); i++) {
    await settle(vet, 12 * 3600);
  }
  // manual build from here: the class change returns the points unspent (no auto re-spread),
  // so the skill tests below learn them by hand
  const manual = await call(t, vet, 'POST', '/v1/party/stats', {
    action: 'autoBuild',
    enabled: false,
  });
  expect(manual.statusCode, manual.body).toBe(200);
}, 120_000);
afterAll(async () => {
  await t.close();
});

async function me(s: Session): Promise<Me> {
  const res = await call(t, s, 'GET', '/v1/me');
  expect(res.statusCode).toBe(200);
  return res.json<Me>();
}

async function settle(s: Session, sec = 15): Promise<void> {
  t.clock.advance(sec);
  const res = await call(t, s, 'POST', '/v1/idle/settle');
  expect(res.statusCode, res.body).toBe(200);
}

describe('POST /v1/party/equip', () => {
  it('equips a bag item (old one to the bag), unequips, and replays by key', async () => {
    const s = await guest(t);
    const [sword] = await grant(t, s.accountId, {
      items: [{ baseId: 'sword_5', rarity: 'rare', ilvl: 5 }],
    });
    await settle(s);
    const before = await me(s);
    const ch = before.party[0] as Member;
    const old = ch.equipment[0]?.id;
    const body = { characterId: ch.id, slot: 'weapon', itemId: sword };
    const res = await call(t, s, 'POST', '/v1/party/equip', body, 'equip-key-0001');
    expect(res.statusCode, res.body).toBe(200);
    const r = res.json<{ stateVersion: number; character: Member }>();
    expect(r.character.equipment.map((e) => e.id)).toEqual([sword]);
    expect(r.stateVersion).toBe(before.player.stateVersion + 1);
    const after = await me(s);
    expect(after.bag.map((b) => b.id)).toContain(old);
    expect(after.bag.map((b) => b.id)).not.toContain(sword);

    const again = await call(t, s, 'POST', '/v1/party/equip', body, 'equip-key-0001');
    expect(again.statusCode).toBe(200);
    expect(again.headers['idempotent-replayed']).toBe('true');
    expect((await me(s)).player.stateVersion).toBe(r.stateVersion);

    const off = await call(t, s, 'POST', '/v1/party/equip', { ...body, itemId: null });
    expect(off.statusCode).toBe(200);
    expect(off.json<{ character: Member }>().character.equipment).toEqual([]);
    const empty = await call(t, s, 'POST', '/v1/party/equip', { ...body, itemId: null });
    expect(empty.statusCode).toBe(409);
    expect(errorCode(empty)).toBe('SLOT_EMPTY');
    const audits = await t.db.itemAudit.findMany({
      where: { itemId: sword ?? '' },
      orderBy: { id: 'asc' },
    });
    expect(audits.map((a) => a.reason)).toEqual(['test_fixture', 'equip', 'unequip']);
  });

  it('rejects stale settlement, wrong slot, unusable, unidentified and foreign items', async () => {
    const s = await guest(t);
    const other = await guest(t);
    const [orb, epic, sword] = await grant(t, s.accountId, {
      items: [
        { baseId: 'orb_1', rarity: 'common', ilvl: 1 },
        { baseId: 'sword_10', rarity: 'epic', ilvl: 10 },
        { baseId: 'sword_5', rarity: 'magic', ilvl: 5 },
      ],
    });
    const [foreign] = await grant(t, other.accountId, {
      items: [{ baseId: 'sword_5', rarity: 'common', ilvl: 5 }],
    });
    const chId = (await me(s)).party[0]?.id ?? '';
    t.clock.advance(120);
    const stale = await call(t, s, 'POST', '/v1/party/equip', {
      characterId: chId,
      slot: 'weapon',
      itemId: sword,
    });
    expect(stale.statusCode).toBe(409);
    expect(errorCode(stale)).toBe('SETTLE_REQUIRED');
    await settle(s, 0);

    const cases: [unknown, number, string][] = [
      [{ characterId: chId, slot: 'offhand', itemId: sword }, 400, 'WRONG_SLOT'],
      // a recruit may use sword / staff / bow (class weaponTypes) but no offhand
      [{ characterId: chId, slot: 'offhand', itemId: orb }, 409, 'CLASS_CANNOT_USE'],
      [{ characterId: chId, slot: 'weapon', itemId: epic }, 409, 'ITEM_UNIDENTIFIED'],
      [{ characterId: chId, slot: 'weapon', itemId: foreign }, 404, 'ITEM_NOT_FOUND'],
      [{ characterId: other.accountId, slot: 'weapon', itemId: sword }, 404, 'CHARACTER_NOT_FOUND'],
      [{ characterId: chId, slot: 'cape', itemId: sword }, 400, 'VALIDATION_ERROR'],
    ];
    const v = (await me(s)).player.stateVersion;
    for (const [body, status, code] of cases) {
      const res = await call(t, s, 'POST', '/v1/party/equip', body);
      expect(res.statusCode, JSON.stringify(body)).toBe(status);
      expect(errorCode(res)).toBe(code);
    }
    expect((await me(s)).player.stateVersion).toBe(v);
  });

  it('the next settlement after equipping uses the new loadout efficiency', async () => {
    const s = await guest(t);
    const [w0, w1, w2] = await grant(t, s.accountId, {
      items: [
        { baseId: 'sword_10', rarity: 'rare', ilvl: 10 },
        { baseId: 'sword_10', rarity: 'rare', ilvl: 10 },
        { baseId: 'sword_10', rarity: 'rare', ilvl: 10 },
      ],
    });
    await settle(s);
    const oldParty = (await loadIdleState(t.db, t.game.data, s.accountId)).party;
    const oldHash = loadoutHash(oldParty);

    const party = (await me(s)).party;
    for (const [i, id] of [w0, w1, w2].entries()) {
      const res = await call(t, s, 'POST', '/v1/party/equip', {
        characterId: party[i]?.id,
        slot: 'weapon',
        itemId: id,
      });
      expect(res.statusCode, res.body).toBe(200);
    }
    const newParty = (await loadIdleState(t.db, t.game.data, s.accountId)).party;
    const newHash = loadoutHash(newParty);
    expect(newHash).not.toBe(oldHash);

    // record what the settlement asks the efficiency service for (after the merged
    // background re-warm of the equips has run, so only the settlement is recorded)
    const eff = t.app.rune.efficiency;
    await new Promise((r) => setTimeout(r, 300));
    await eff.idle();
    expect(eff.pendingCount()).toBe(0);
    const seen: { hash: string; effs: Map<string, Efficiency> }[] = [];
    const orig = eff.forSettle.bind(eff);
    eff.forSettle = async (p: readonly Character[], mapId: string) => {
      const effs = await orig(p, mapId);
      seen.push({ hash: loadoutHash(p), effs });
      return effs;
    };
    try {
      await settle(s, 600);
    } finally {
      eff.forSettle = orig;
    }
    expect(seen.map((x) => x.hash)).toEqual([newHash]);
    const used = seen[0]?.effs.get('wheatfield_1');
    const before = await eff.get(oldParty, 'wheatfield_1');
    expect(used?.loadoutHash).toBe(newHash);
    expect(before.loadoutHash).toBe(oldHash);
    // stronger weapons kill faster on the same map
    const rate = (e: Efficiency | undefined): number =>
      Object.values(e?.killsPerMin ?? {}).reduce((a, b) => a + b, 0);
    expect(rate(used)).toBeGreaterThan(rate(before));
  });
});

describe('POST /v1/party/stats', () => {
  it('allocates, auto-allocates and resets (daily free, then gold)', async () => {
    const s = await guest(t);
    await settle(s);
    const off = await call(t, s, 'POST', '/v1/party/stats', {
      action: 'autoBuild',
      enabled: false,
    });
    expect(off.statusCode, off.body).toBe(200);
    expect(off.json<{ autoBuild: boolean }>().autoBuild).toBe(false);
    await settle(s, 3600);
    const ch = (await me(s)).party[0] as Member;
    expect(ch.level).toBeGreaterThan(1);
    // (the first 15 s settlement may already have auto-allocated a level-up)
    const str0 = ch.allocated['str'] ?? 0;
    const vit0 = ch.allocated['vit'] ?? 0;

    const alloc = await call(t, s, 'POST', '/v1/party/stats', {
      action: 'allocate',
      characterId: ch.id,
      points: { str: 2, vit: 1 },
    });
    expect(alloc.statusCode, alloc.body).toBe(200);
    expect(alloc.json<{ character: Member }>().character.allocated).toMatchObject({
      str: str0 + 2,
      vit: vit0 + 1,
    });
    const tooMany = await call(t, s, 'POST', '/v1/party/stats', {
      action: 'allocate',
      characterId: ch.id,
      points: { str: 999 },
    });
    expect(tooMany.statusCode).toBe(409);
    expect(errorCode(tooMany)).toBe('NOT_ENOUGH_POINTS');
    const badAttr = await call(t, s, 'POST', '/v1/party/stats', {
      action: 'allocate',
      characterId: ch.id,
      points: { charm: 1 },
    });
    expect(badAttr.statusCode).toBe(400);
    expect(errorCode(badAttr)).toBe('VALIDATION_ERROR');

    const auto = await call(t, s, 'POST', '/v1/party/stats', {
      action: 'auto',
      characterId: ch.id,
    });
    expect(auto.statusCode).toBe(200);
    const autoAgain = await call(t, s, 'POST', '/v1/party/stats', {
      action: 'auto',
      characterId: ch.id,
    });
    expect(errorCode(autoAgain)).toBe('NOT_ENOUGH_POINTS');

    const reset = { action: 'reset', characterId: ch.id };
    const free = await call(t, s, 'POST', '/v1/party/stats', reset);
    expect(free.statusCode).toBe(200);
    expect(free.json<{ feeGold: number }>().feeGold).toBe(0);
    const nothing = await call(t, s, 'POST', '/v1/party/stats', reset);
    expect(errorCode(nothing)).toBe('NOTHING_TO_RESET');
    await call(t, s, 'POST', '/v1/party/stats', { action: 'auto', characterId: ch.id });

    // the second reset of the day costs 1000 × level gold
    const fee = 1000 * ch.level;
    const g0 = (await me(s)).player.gold;
    if (g0 < fee) {
      const poor = await call(t, s, 'POST', '/v1/party/stats', reset);
      expect(errorCode(poor)).toBe('NOT_ENOUGH_GOLD');
      await grant(t, s.accountId, { gold: fee });
    }
    const g1 = (await me(s)).player.gold;
    const paid = await call(t, s, 'POST', '/v1/party/stats', reset);
    expect(paid.statusCode, paid.body).toBe(200);
    expect(paid.json<{ feeGold: number; gold: number }>()).toMatchObject({
      feeGold: fee,
      gold: g1 - fee,
    });
  });
});

describe('POST /v1/party/class-change', () => {
  it('rejects a recruit below the unlock level and unknown classes', async () => {
    const s = await guest(t);
    await settle(s);
    const chId = (await me(s)).party[0]?.id;
    const cases: [string, number, string][] = [
      ['blade_guard', 409, 'LEVEL_TOO_LOW'],
      ['no_such_class', 400, 'UNKNOWN_CLASS'],
      ['cleric', 409, 'LEVEL_TOO_LOW'],
    ];
    for (const [classId, status, code] of cases) {
      const res = await call(t, s, 'POST', '/v1/party/class-change', {
        characterId: chId,
        classId,
      });
      expect(res.statusCode, classId).toBe(status);
      expect(errorCode(res)).toBe(code);
    }
  });

  it('promotes at level 10; gear the new class cannot use goes to the bag', async () => {
    await settle(vet);
    const party = (await me(vet)).party;
    expect(party.every((c) => c.level >= 10)).toBe(true);
    const guard = await call(t, vet, 'POST', '/v1/party/class-change', {
      characterId: party[0]?.id,
      classId: 'blade_guard',
    });
    expect(guard.statusCode, guard.body).toBe(200);
    const g = guard.json<{
      character: Member;
      unequippedItemIds: string[];
      grantedItemIds: string[];
    }>();
    expect(g.character.classId).toBe('blade_guard');
    expect(g.unequippedItemIds).toEqual([]);
    expect(g.grantedItemIds).toEqual([]);
    expect(g.character.equipment).toHaveLength(1);

    const mage = await call(t, vet, 'POST', '/v1/party/class-change', {
      characterId: party[1]?.id,
      classId: 'arcanist',
    });
    expect(mage.statusCode).toBe(200);
    const m = mage.json<{
      character: Member;
      unequippedItemIds: string[];
      grantedItemIds: string[];
    }>();
    expect(m.unequippedItemIds).toEqual([party[1]?.equipment[0]?.id]);
    // the class starter staff is created (audited) and equipped in the freed weapon slot
    expect(m.grantedItemIds).toHaveLength(1);
    expect(m.character.equipment.map((e) => [e.id, e.slot, e.baseId])).toEqual([
      [m.grantedItemIds[0], 'weapon', 'staff_1'],
    ]);
    expect((await me(vet)).bag.map((b) => b.id)).toContain(party[1]?.equipment[0]?.id);
    const audit = await t.db.itemAudit.findMany({ where: { itemId: m.grantedItemIds[0] ?? '' } });
    expect(audit.map((a) => [a.action, a.reason])).toEqual([['create', 'class_starter']]);

    // ranger: a bow already in the weapon slot keeps it; the starter bow goes to the bag
    const [bow] = await grant(t, vet.accountId, {
      items: [{ baseId: 'bow_5', rarity: 'rare', ilvl: 5 }],
    });
    await settle(vet);
    const eq = await call(t, vet, 'POST', '/v1/party/equip', {
      characterId: party[2]?.id,
      slot: 'weapon',
      itemId: bow,
    });
    expect(eq.statusCode, eq.body).toBe(200);
    const ranger = await call(t, vet, 'POST', '/v1/party/class-change', {
      characterId: party[2]?.id,
      classId: 'ranger',
    });
    expect(ranger.statusCode, ranger.body).toBe(200);
    const r = ranger.json<{ character: Member; grantedItemIds: string[] }>();
    expect(r.character.equipment.map((e) => e.id)).toEqual([bow]);
    expect(r.grantedItemIds).toHaveLength(1);
    expect((await me(vet)).bag.find((b) => b.id === r.grantedItemIds[0])?.baseId).toBe('bow_1');

    const twice = await call(t, vet, 'POST', '/v1/party/class-change', {
      characterId: party[0]?.id,
      classId: 'arcanist',
    });
    expect(errorCode(twice)).toBe('NOT_NEXT_CLASS');
  });
});

describe('POST /v1/party/skills', () => {
  it('learns class skills, slots owned runes and resets', async () => {
    await settle(vet);
    const state = await me(vet);
    const bg = state.party.find((c) => c.classId === 'blade_guard') as Member;
    // a rune this account has not looted yet (elites drop some during the levelling)
    const rune = ['delay', 'echo', 'leech', 'trigger', 'convert_fire', 'convert_ice'].find(
      (id) => (state.player.runes[id] ?? 0) === 0,
    );
    expect(rune).toBeDefined();
    const learn = await call(t, vet, 'POST', '/v1/party/skills', {
      action: 'learn',
      characterId: bg.id,
      skillId: 'heavy_slash',
      levels: 2,
    });
    expect(learn.statusCode, learn.body).toBe(200);
    expect(learn.json<{ character: Member }>().character.skills['heavy_slash']).toBe(2);

    const fails: [unknown, number, string][] = [
      [{ action: 'learn', characterId: bg.id, skillId: 'nope' }, 400, 'UNKNOWN_SKILL'],
      [{ action: 'learn', characterId: bg.id, skillId: 'fireball' }, 409, 'WRONG_CLASS'],
      [
        { action: 'runes', characterId: bg.id, skillId: 'heavy_slash', runeIds: [rune] },
        409,
        'RUNE_NOT_OWNED',
      ],
      [
        { action: 'runes', characterId: bg.id, skillId: 'whirlwind', runeIds: ['echo'] },
        409,
        'SKILL_NOT_LEARNED',
      ],
      [
        {
          action: 'runes',
          characterId: bg.id,
          skillId: 'heavy_slash',
          runeIds: ['spread'],
        },
        409,
        'RUNE_NOT_APPLICABLE',
      ],
      [
        {
          action: 'runes',
          characterId: bg.id,
          skillId: 'heavy_slash',
          runeIds: ['split', 'spread'],
        },
        409,
        'RUNES_EXCLUSIVE',
      ],
    ];
    for (const [body, status, code] of fails) {
      const res = await call(t, vet, 'POST', '/v1/party/skills', body);
      expect(res.statusCode, JSON.stringify(body)).toBe(status);
      expect(errorCode(res)).toBe(code);
    }

    await grant(t, vet.accountId, { runes: { [rune ?? '']: 1 } });
    const runes = await call(t, vet, 'POST', '/v1/party/skills', {
      action: 'runes',
      characterId: bg.id,
      skillId: 'heavy_slash',
      runeIds: [rune],
    });
    expect(runes.statusCode, runes.body).toBe(200);
    expect(runes.json<{ character: Member }>().character.skillRunes).toEqual({
      heavy_slash: [rune],
    });

    const reset = await call(t, vet, 'POST', '/v1/party/skills', {
      action: 'reset',
      characterId: bg.id,
    });
    expect(reset.statusCode).toBe(200);
    const r = reset.json<{ character: Member; feeGold: number }>();
    expect(r.character.skills).toEqual({});
    expect(r.character.skillRunes).toEqual({});
  });

  it('sets the auto-cast order (GDD 4.2): validated, settle-gated, idempotent, in /me', async () => {
    await settle(vet);
    const bg = (await me(vet)).party.find((c) => c.classId === 'blade_guard') as Member;
    for (const skillId of ['heavy_slash', 'whirlwind', 'war_cry']) {
      const res = await call(t, vet, 'POST', '/v1/party/skills', {
        action: 'learn',
        characterId: bg.id,
        skillId,
      });
      expect(res.statusCode, res.body).toBe(200);
    }
    const before = await me(vet);
    const m0 = before.party.find((c) => c.id === bg.id) as Member;
    expect(m0.autoCast).toEqual([]);
    expect(m0.skillBar).toEqual(['heavy_slash', 'whirlwind', 'war_cry']);

    const fails: [unknown, number, string][] = [
      [{ action: 'order', characterId: bg.id, skillIds: ['nope'] }, 400, 'UNKNOWN_SKILL'],
      [{ action: 'order', characterId: bg.id, skillIds: ['fireball'] }, 409, 'WRONG_CLASS'],
      [
        { action: 'order', characterId: bg.id, skillIds: ['shield_bash'] },
        409,
        'SKILL_NOT_LEARNED',
      ],
      [
        { action: 'order', characterId: bg.id, skillIds: ['sword_mastery'] },
        409,
        'NOT_ACTIVE_SKILL',
      ],
      [
        { action: 'order', characterId: bg.id, skillIds: ['war_cry', 'war_cry'] },
        409,
        'DUPLICATE_SKILL',
      ],
      [
        {
          action: 'order',
          characterId: bg.id,
          skillIds: ['war_cry', 'heavy_slash', 'whirlwind', 'shield_bash', 'fireball'],
        },
        409,
        'TOO_MANY_SKILLS',
      ],
      [{ action: 'order', characterId: bg.id }, 400, 'VALIDATION_ERROR'],
    ];
    for (const [body, status, code] of fails) {
      const res = await call(t, vet, 'POST', '/v1/party/skills', body);
      expect(res.statusCode, JSON.stringify(body)).toBe(status);
      expect(errorCode(res)).toBe(code);
    }
    expect((await me(vet)).player.stateVersion).toBe(before.player.stateVersion);

    const body = { action: 'order', characterId: bg.id, skillIds: ['war_cry', 'heavy_slash'] };
    const key = '6f0c1d5e-9a43-4b8e-8d3c-2f1a0b7c9e11';
    const ok = await call(t, vet, 'POST', '/v1/party/skills', body, key);
    expect(ok.statusCode, ok.body).toBe(200);
    const okMember = ok.json<{ character: Member; stateVersion: number }>();
    expect(okMember.character.autoCast).toEqual(['war_cry', 'heavy_slash']);
    expect(okMember.character.skillBar).toEqual(['war_cry', 'heavy_slash']);
    const replay = await call(t, vet, 'POST', '/v1/party/skills', body, key);
    expect(replay.headers['idempotent-replayed']).toBe('true');
    const after = await me(vet);
    expect(after.player.stateVersion).toBe(okMember.stateVersion);
    expect(after.party.find((c) => c.id === bg.id)?.autoCast).toEqual(['war_cry', 'heavy_slash']);
    // the order is part of the loadout: the efficiency hash changes
    const st = await loadIdleState(t.db, t.game.data, vet.accountId);
    const without = st.party.map((c): Character => ({ ...c, autoCast: [] }));
    expect(loadoutHash(st.party)).not.toBe(loadoutHash(without));

    // 60 s settle gate, like every loadout change
    t.clock.advance(120);
    const stale = await call(t, vet, 'POST', '/v1/party/skills', {
      action: 'order',
      characterId: bg.id,
      skillIds: [],
    });
    expect(stale.statusCode).toBe(409);
    expect(errorCode(stale)).toBe('SETTLE_REQUIRED');
    await settle(vet);
    const cleared = await call(t, vet, 'POST', '/v1/party/skills', {
      action: 'order',
      characterId: bg.id,
      skillIds: [],
    });
    expect(cleared.statusCode, cleared.body).toBe(200);
    const c = cleared.json<{ character: Member }>().character;
    expect(c.autoCast).toEqual([]);
    expect(c.skillBar).toEqual(['heavy_slash', 'whirlwind', 'war_cry']);
  });
});
