// M13 GDD gaps: soul-card extraction (抽魂鉗, GDD 10), respec status in /me (GDD 2.4) and the
// free attribute / skill reset that comes with a class change.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { boostParty, grant } from './fixtures.js';
import { call, createTestApp, errorCode, guest, type Session, type TestApp } from './helpers.js';

interface Member {
  id: string;
  classId: string;
  level: number;
  allocated: Record<string, number>;
  skills: Record<string, number>;
}
interface Respec {
  freeLeft: number;
  nextCost: Record<string, number>;
}
interface Me {
  player: {
    gold: number;
    materials: Record<string, number>;
    respec: Respec;
    autoBuild: boolean;
  };
  party: Member[];
  bag: { id: string; cards: { id: string; gold?: boolean }[] }[];
  cards: Record<string, { count: number; gold: number }>;
}

let t: TestApp;

beforeAll(async () => {
  t = await createTestApp();
});
afterAll(async () => {
  await t.close();
});

async function me(s: Session): Promise<Me> {
  const res = await call(t, s, 'GET', '/v1/me');
  expect(res.statusCode, res.body).toBe(200);
  return res.json<Me>();
}

async function settle(s: Session, sec = 15): Promise<void> {
  t.clock.advance(sec);
  const res = await call(t, s, 'POST', '/v1/idle/settle');
  expect(res.statusCode, res.body).toBe(200);
}

const sum = (r: Record<string, number>): number => Object.values(r).reduce((a, b) => a + b, 0);

describe('POST /v1/items/extract-cards', () => {
  it('returns the cards to the pool, destroys the item and spends the tongs', async () => {
    const s = await guest(t);
    const [sword, plain] = await grant(t, s.accountId, {
      items: [
        { baseId: 'sword_10', rarity: 'epic', ilvl: 10 },
        { baseId: 'sword_5', rarity: 'rare', ilvl: 5 },
      ],
      gold: 5000,
      cards: { windmill_moth_card: 1 },
      materials: { diamondChisel: 1 },
    });
    expect((await call(t, s, 'POST', '/v1/items/identify', { itemId: sword })).statusCode).toBe(
      200,
    );
    await call(t, s, 'POST', '/v1/items/socket', { action: 'addSocket', itemId: sword });
    const ins = await call(t, s, 'POST', '/v1/items/socket', {
      action: 'insertCard',
      itemId: sword,
      cardId: 'windmill_moth_card',
    });
    expect(ins.statusCode, ins.body).toBe(200);
    const url = '/v1/items/extract-cards';

    const none = await call(t, s, 'POST', url, { itemId: plain });
    expect(none.statusCode).toBe(409);
    expect(errorCode(none)).toBe('NO_CARDS_SOCKETED');
    const noTongs = await call(t, s, 'POST', url, { itemId: sword });
    expect(noTongs.statusCode).toBe(409);
    expect(errorCode(noTongs)).toBe('NOT_ENOUGH_MATERIALS');
    const missing = await call(t, s, 'POST', url, {
      itemId: '00000000-0000-4000-8000-000000000000',
    });
    expect(missing.statusCode).toBe(404);

    await grant(t, s.accountId, { materials: { cardTongs: 1 } });
    const res = await call(t, s, 'POST', url, { itemId: sword }, 'extract-key-0001');
    expect(res.statusCode, res.body).toBe(200);
    const b = res.json<{
      destroyedItemId: string;
      extracted: string[];
      cards: Record<string, { count: number; gold: number }>;
      materials: Record<string, number>;
    }>();
    expect(b.destroyedItemId).toBe(sword);
    expect(b.extracted).toEqual(['windmill_moth_card']);
    expect(b.cards).toEqual({ windmill_moth_card: { count: 1, gold: 0 } });
    expect(b.materials['cardTongs']).toBe(0);
    // replay: same answer, nothing spent twice
    const again = await call(t, s, 'POST', url, { itemId: sword }, 'extract-key-0001');
    expect(again.json()).toEqual(res.json());

    const after = await me(s);
    expect(after.bag.map((i) => i.id)).not.toContain(sword);
    expect(after.cards['windmill_moth_card']).toEqual({ count: 1, gold: 0 });
    const audit = await t.db.itemAudit.findMany({
      where: { itemId: sword ?? '', action: 'destroy' },
    });
    expect(audit.map((a) => a.reason)).toEqual(['extract_cards']);
  });

  it('refuses equipped items (unequip first)', async () => {
    const s = await guest(t);
    const [sword] = await grant(t, s.accountId, {
      items: [{ baseId: 'sword_10', rarity: 'epic', ilvl: 10 }],
      gold: 5000,
      cards: { windmill_moth_card: 1 },
      materials: { cardTongs: 1 },
    });
    await call(t, s, 'POST', '/v1/items/identify', { itemId: sword });
    await call(t, s, 'POST', '/v1/items/socket', { action: 'addSocket', itemId: sword });
    await grant(t, s.accountId, { materials: { diamondChisel: 1 } });
    await call(t, s, 'POST', '/v1/items/socket', { action: 'addSocket', itemId: sword });
    await call(t, s, 'POST', '/v1/items/socket', {
      action: 'insertCard',
      itemId: sword,
      cardId: 'windmill_moth_card',
    });
    await settle(s);
    const ch = (await me(s)).party[0] as Member;
    const eq = await call(t, s, 'POST', '/v1/party/equip', {
      characterId: ch.id,
      slot: 'weapon',
      itemId: sword,
    });
    expect(eq.statusCode, eq.body).toBe(200);
    const res = await call(t, s, 'POST', '/v1/items/extract-cards', { itemId: sword });
    expect(res.statusCode).toBe(409);
    expect(errorCode(res)).toBe('ITEM_NOT_IN_INVENTORY');
  });
});

describe('respec status (GET /v1/me player.respec)', () => {
  it("shows the free reset, then each member's gold cost; reset answers carry it too", async () => {
    const s = await guest(t);
    await boostParty(t, s.accountId, 12, ['blade_guard', 'arcanist', 'ranger']);
    await settle(s);
    const m0 = await me(s);
    const ids = m0.party.map((c) => c.id);
    expect(m0.player.respec).toEqual({
      freeLeft: 1,
      nextCost: Object.fromEntries(ids.map((id) => [id, 0])),
    });
    const free = await call(t, s, 'POST', '/v1/party/stats', {
      action: 'reset',
      characterId: ids[0],
    });
    expect(free.statusCode, free.body).toBe(200);
    const levels = Object.fromEntries(m0.party.map((c) => [c.id, 1000 * c.level]));
    expect(free.json<{ feeGold: number; respec: Respec }>()).toMatchObject({
      feeGold: 0,
      respec: { freeLeft: 0, nextCost: levels },
    });
    expect((await me(s)).player.respec).toEqual({ freeLeft: 0, nextCost: levels });
    const skills = await call(t, s, 'POST', '/v1/party/skills', {
      action: 'reset',
      characterId: ids[1],
    });
    // no gold yet: refused, status unchanged
    expect(errorCode(skills)).toBe('NOT_ENOUGH_GOLD');
    // next Taipei day: free again
    t.clock.advance(16 * 3600);
    expect((await me(s)).player.respec.freeLeft).toBe(1);
  });
});

describe("class change resets the member's points (free respec)", () => {
  it('with auto build on: points re-spread for the new class; daily free respec untouched', async () => {
    const s = await guest(t);
    await boostParty(t, s.accountId, 12, ['recruit', 'recruit', 'recruit']);
    await settle(s);
    const before = await me(s);
    const ch = before.party[1] as Member;
    expect(ch.classId).toBe('recruit');
    expect(sum(ch.allocated)).toBeGreaterThan(0);
    const res = await call(t, s, 'POST', '/v1/party/class-change', {
      characterId: ch.id,
      classId: 'arcanist',
    });
    expect(res.statusCode, res.body).toBe(200);
    const r = res.json<{ pointsReset: boolean; character: Member }>();
    expect(r.pointsReset).toBe(true);
    // same number of points, now spread by the arcanist's ratio (int-heavy)
    expect(sum(r.character.allocated)).toBe(sum(ch.allocated));
    expect(r.character.allocated['int'] ?? 0).toBeGreaterThan(ch.allocated['int'] ?? 0);
    expect(sum(r.character.skills)).toBeGreaterThan(0);
    expect((await me(s)).player.respec.freeLeft).toBe(1);
  });

  it('with auto build off: points are returned unspent', async () => {
    const s = await guest(t);
    await boostParty(t, s.accountId, 12, ['recruit', 'recruit', 'recruit']);
    await settle(s);
    const off = await call(t, s, 'POST', '/v1/party/stats', {
      action: 'autoBuild',
      enabled: false,
    });
    expect(off.statusCode).toBe(200);
    const ch = (await me(s)).party[0] as Member;
    const res = await call(t, s, 'POST', '/v1/party/class-change', {
      characterId: ch.id,
      classId: 'blade_guard',
    });
    expect(res.statusCode, res.body).toBe(200);
    const r = res.json<{ pointsReset: boolean; character: Member }>();
    expect(r.pointsReset).toBe(true);
    expect(sum(r.character.allocated)).toBe(0);
    expect(r.character.skills).toEqual({});
    // promote only goes down the tree: the reset cannot be repeated
    const again = await call(t, s, 'POST', '/v1/party/class-change', {
      characterId: ch.id,
      classId: 'blade_guard',
    });
    expect(again.statusCode).toBe(409);
  });
});
