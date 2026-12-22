// ROADMAP M7 acceptance: "new account -> idle -> class change -> equip -> socket a card ->
// refine -> change map" through the HTTP API only. Gear and a card that settlement time
// cannot guarantee come from the test fixture (fixtures.ts: locked tx + inventory service);
// everything else (levels, gold, ore) comes from idle settlements.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { grant } from './fixtures.js';
import { call, createTestApp, guest, type Session, type TestApp } from './helpers.js';

interface Item {
  id: string;
  slot: string;
  refine: number;
  cards: { id: string }[];
  location: string;
}
interface Me {
  player: {
    level: number;
    gold: number;
    mapId: string;
    unlockedMaps: string[];
    materials: Record<string, number>;
    stateVersion: number;
  };
  party: { id: string; classId: string; level: number; equipment: Item[] }[];
  bag: Item[];
}

let t: TestApp;
beforeAll(async () => {
  t = await createTestApp();
});
afterAll(async () => {
  await t.close();
});

async function api(s: Session, method: 'GET' | 'POST', url: string, body?: unknown) {
  const res = await call(t, s, method, url, body);
  expect(res.statusCode, `${method} ${url} ${res.body}`).toBe(200);
  return res;
}
const me = async (s: Session): Promise<Me> => (await api(s, 'GET', '/v1/me')).json<Me>();

describe('full flow through the API', () => {
  it('new account -> idle -> class change -> equip -> socket a card -> refine -> change map', async () => {
    // 1. new account
    const s = await guest(t);
    expect((await me(s)).party.every((c) => c.classId === 'recruit' && c.level === 1)).toBe(true);

    // 2. idle until the party can change class (Lv 10)
    for (let i = 0; i < 8 && (await me(s)).party.some((c) => c.level < 10); i++) {
      t.clock.advance(12 * 3600);
      await api(s, 'POST', '/v1/idle/settle');
    }
    let st = await me(s);
    expect(st.party.every((c) => c.level >= 10)).toBe(true);
    expect(st.player.gold).toBeGreaterThan(0);

    // 3. class change (right after a settlement)
    t.clock.advance(15);
    await api(s, 'POST', '/v1/idle/settle');
    const hero = st.party[0]?.id ?? '';
    const cc = await api(s, 'POST', '/v1/party/class-change', {
      characterId: hero,
      classId: 'blade_guard',
    });
    expect(cc.json<{ character: { classId: string } }>().character.classId).toBe('blade_guard');

    // 4. equip an epic sword (fixture drop), identified with settlement gold
    const [sword] = await grant(t, s.accountId, {
      items: [{ baseId: 'sword_10', rarity: 'epic', ilvl: 10 }],
      cards: { windmill_moth_card: 1 },
    });
    const idf = await api(s, 'POST', '/v1/items/identify', { itemId: sword });
    expect(idf.json<{ item: { identified: boolean } }>().item.identified).toBe(true);
    await api(s, 'POST', '/v1/party/equip', { characterId: hero, slot: 'weapon', itemId: sword });

    // 5. socket a card into the equipped sword
    const sk = await api(s, 'POST', '/v1/items/socket', {
      action: 'insertCard',
      itemId: sword,
      cardId: 'windmill_moth_card',
    });
    expect(sk.json<{ item: Item }>().item.cards).toEqual([{ id: 'windmill_moth_card' }]);

    // 6. refine it with settlement ore and gold (+1 always succeeds)
    st = await me(s);
    expect(st.player.materials['refine_ore'] ?? 0).toBeGreaterThan(0);
    const rf = await api(s, 'POST', '/v1/items/refine', { itemId: sword });
    expect(rf.json<{ success: boolean; to: number }>()).toMatchObject({ success: true, to: 1 });

    // 7. change map to an unlocked one
    expect(st.player.unlockedMaps).toContain('wheatfield_2');
    await api(s, 'POST', '/v1/idle/map', { mapId: 'wheatfield_2' });

    const end = await me(s);
    const gear = end.party[0]?.equipment.find((e) => e.id === sword);
    expect(gear).toMatchObject({
      refine: 1,
      location: 'equipped',
      cards: [{ id: 'windmill_moth_card' }],
    });
    expect(end.party[0]?.classId).toBe('blade_guard');
    expect(end.player.mapId).toBe('wheatfield_2');
    // the next settlement runs on the new map with the new loadout
    t.clock.advance(600);
    const next = await api(s, 'POST', '/v1/idle/settle');
    expect(
      next.json<{ summary: { requestedMapId: string; kills: number } }>().summary,
    ).toMatchObject({
      requestedMapId: 'wheatfield_2',
    });
  });
});
