// ROADMAP M7: /items/identify | refine | reforge | socket | filter, /cards/fuse and
// /sim/preview (success and failure cases); the stored filter drives settlement; kept drops
// in the event script carry the stored item uuid.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { grant } from './fixtures.js';
import { call, createTestApp, errorCode, guest, type Session, type TestApp } from './helpers.js';

interface Item {
  id: string;
  baseId: string;
  rarity: string;
  identified: boolean;
  bound: boolean;
  refine: number;
  stats: Record<string, number>;
  sockets: number;
  cards: { id: string; gold?: boolean }[];
  affixes?: { id: string; value: number; tier: number }[];
  location: string;
}
interface Me {
  player: {
    stateVersion: number;
    gold: number;
    materials: Record<string, number>;
    filterRules: unknown[];
  };
  party: { id: string; classId: string; equipment: Item[] }[];
  bag: Item[];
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
  expect(res.statusCode).toBe(200);
  return res.json<Me>();
}

async function settle(s: Session, sec = 15): Promise<void> {
  t.clock.advance(sec);
  const res = await call(t, s, 'POST', '/v1/idle/settle');
  expect(res.statusCode, res.body).toBe(200);
}

async function expectError(
  s: Session,
  method: 'POST' | 'PUT',
  url: string,
  body: unknown,
  status: number,
  code: string,
): Promise<void> {
  const res = await call(t, s, method, url, body);
  expect(res.statusCode, `${url} ${JSON.stringify(body)} ${res.body}`).toBe(status);
  expect(errorCode(res)).toBe(code);
}

describe('POST /v1/items/identify', () => {
  it('identifies for gold or a scroll; epic binds', async () => {
    const s = await guest(t);
    const [a, b, c] = await grant(t, s.accountId, {
      items: [
        { baseId: 'sword_10', rarity: 'epic', ilvl: 10 },
        { baseId: 'body_12', rarity: 'epic', ilvl: 12 },
        { baseId: 'sword_5', rarity: 'rare', ilvl: 5 },
      ],
    });
    await expectError(s, 'POST', '/v1/items/identify', { itemId: a }, 409, 'NOT_ENOUGH_GOLD');
    const hidden = (await me(s)).bag.find((i) => i.id === a);
    expect(hidden?.identified).toBe(false);
    expect(hidden?.affixes).toBeUndefined();

    await grant(t, s.accountId, { gold: 600 });
    const res = await call(t, s, 'POST', '/v1/items/identify', { itemId: a });
    expect(res.statusCode, res.body).toBe(200);
    const r = res.json<{ item: Item; costGold: number; gold: number }>();
    expect(r.costGold).toBe(500);
    expect(r.gold).toBe(100);
    expect(r.item).toMatchObject({ identified: true, bound: true });
    expect(r.item.affixes?.length).toBeGreaterThanOrEqual(4);

    await expectError(s, 'POST', '/v1/items/identify', { itemId: a }, 409, 'ALREADY_IDENTIFIED');
    await expectError(s, 'POST', '/v1/items/identify', { itemId: c }, 409, 'ALREADY_IDENTIFIED');
    const scroll = { itemId: b, payWith: 'scroll' };
    await expectError(s, 'POST', '/v1/items/identify', scroll, 409, 'NOT_ENOUGH_MATERIALS');
    await grant(t, s.accountId, { materials: { identifyScroll: 1 } });
    const sr = await call(t, s, 'POST', '/v1/items/identify', scroll);
    expect(sr.statusCode).toBe(200);
    expect(sr.json<{ materials: Record<string, number>; costGold: number }>()).toMatchObject({
      costGold: 0,
      materials: { identifyScroll: 0 },
    });
  });
});

describe('POST /v1/items/refine', () => {
  it('refines with ore and gold, up to the max level; the guard stone saves a downgrade', async () => {
    const s = await guest(t);
    const [w] = await grant(t, s.accountId, {
      items: [{ baseId: 'sword_1', rarity: 'common', ilvl: 1 }],
    });
    await expectError(s, 'POST', '/v1/items/refine', { itemId: w }, 409, 'NOT_ENOUGH_GOLD');
    await grant(t, s.accountId, { gold: 50_000_000, materials: { refine_ore: 2000 } });
    const first = await call(t, s, 'POST', '/v1/items/refine', { itemId: w });
    expect(first.statusCode, first.body).toBe(200);
    const f = first.json<{
      success: boolean;
      from: number;
      to: number;
      cost: { ore: number; gold: number };
      gold: number;
      materials: Record<string, number>;
      item: Item;
    }>();
    // +1 is 100 %: 1 ore, 200 × 1² × (1/10 + 1) = 220 gold
    expect(f).toMatchObject({ success: true, from: 0, to: 1, cost: { ore: 1, gold: 220 } });
    expect(f.item.refine).toBe(1);
    // sword_1 atk 11 × (1 + 1 × weaponPerLevel 0.04) = 11.44 -> 11.4
    expect(f.item.stats).toEqual({ atk: 11.4 });
    expect(f.gold).toBe(50_000_000 - 220);
    expect(f.materials['refine_ore']).toBe(1999);

    // below the downgrade level a guard stone is irrelevant: guard without one is allowed
    const g = await call(t, s, 'POST', '/v1/items/refine', { itemId: w, guard: true });
    expect(g.statusCode, g.body).toBe(200);
    expect(g.json<{ guardUsed: boolean; to: number }>()).toMatchObject({ guardUsed: false, to: 2 });

    let level = 2;
    let guards = 0;
    for (let i = 0; i < 400 && level < 10; i++) {
      t.clock.advance(1.1); // refine: 60 / min
      const guard = level === 9;
      if (guard && guards === 0) {
        await grant(t, s.accountId, { materials: { guardStone: 1 } });
        guards = 1;
      }
      const res = await call(t, s, 'POST', '/v1/items/refine', { itemId: w, guard });
      expect(res.statusCode, res.body).toBe(200);
      const r = res.json<{
        success: boolean;
        from: number;
        to: number;
        guardUsed: boolean;
        materials: Record<string, number>;
      }>();
      expect(r.from).toBe(level);
      if (r.success) expect(r.to).toBe(level + 1);
      else if (r.from + 1 >= 10) {
        // +10 failure: the guard stone keeps the level and is spent
        expect(r.guardUsed).toBe(true);
        expect(r.to).toBe(level);
        expect(r.materials['guardStone'] ?? 0).toBe(0);
        guards = 0;
      } else expect(r.to).toBe(level); // +5..+9 failures keep the level
      level = r.to;
    }
    expect(level).toBe(10);
    const item = (await me(s)).bag.find((i) => i.id === w);
    expect(item).toMatchObject({ refine: 10, bound: true }); // +7 binds
    await expectError(s, 'POST', '/v1/items/refine', { itemId: w }, 409, 'REFINE_MAX_LEVEL');
  });

  it('rejects unidentified, foreign and stale-equipped items; no ore -> NOT_ENOUGH_MATERIALS', async () => {
    const s = await guest(t);
    const o = await guest(t);
    const [epic, plain] = await grant(t, s.accountId, {
      items: [
        { baseId: 'sword_10', rarity: 'epic', ilvl: 10 },
        { baseId: 'sword_1', rarity: 'common', ilvl: 1 },
      ],
      gold: 10_000,
    });
    const [foreign] = await grant(t, o.accountId, {
      items: [{ baseId: 'sword_1', rarity: 'common', ilvl: 1 }],
    });
    const url = '/v1/items/refine';
    await expectError(s, 'POST', url, { itemId: epic }, 409, 'ITEM_UNIDENTIFIED');
    await expectError(s, 'POST', url, { itemId: foreign }, 404, 'ITEM_NOT_FOUND');
    await expectError(s, 'POST', url, { itemId: plain }, 409, 'NOT_ENOUGH_MATERIALS');
    // the equipped starter sword is part of the loadout: needs a fresh settlement
    const starter = (await me(s)).party[0]?.equipment[0]?.id;
    await grant(t, s.accountId, { materials: { refine_ore: 5 } });
    t.clock.advance(120);
    await expectError(s, 'POST', url, { itemId: starter }, 409, 'SETTLE_REQUIRED');
    await settle(s, 0);
    const ok = await call(t, s, 'POST', url, { itemId: starter });
    expect(ok.statusCode, ok.body).toBe(200);
    expect(ok.json<{ item: Item }>().item.location).toBe('equipped');
  });
});

describe('POST /v1/items/reforge', () => {
  it('rerolls one affix for a soul crystal and locks that index', async () => {
    const s = await guest(t);
    const [r] = await grant(t, s.accountId, {
      items: [{ baseId: 'body_12', rarity: 'rare', ilvl: 12 }],
    });
    const url = '/v1/items/reforge';
    await expectError(s, 'POST', url, { itemId: r, affixIndex: 0 }, 409, 'NOT_ENOUGH_MATERIALS');
    await grant(t, s.accountId, { materials: { soulCrystal: 3 } });
    const res = await call(t, s, 'POST', url, { itemId: r, affixIndex: 0 });
    expect(res.statusCode, res.body).toBe(200);
    const b = res.json<{ item: Item; materials: Record<string, number> }>();
    expect(b.materials['soulCrystal']).toBe(2);
    await expectError(s, 'POST', url, { itemId: r, affixIndex: 1 }, 409, 'REFORGE_LOCKED');
    await expectError(s, 'POST', url, { itemId: r, affixIndex: 9 }, 400, 'BAD_AFFIX_INDEX');
    const again = await call(t, s, 'POST', url, { itemId: r, affixIndex: 0 });
    expect(again.statusCode).toBe(200);
    expect((await me(s)).player.materials['soulCrystal']).toBe(1);
  });
});

describe('POST /v1/items/socket and /v1/cards/fuse', () => {
  it('adds sockets with a chisel and sockets owned cards that fit', async () => {
    const s = await guest(t);
    const [epic, rare, body] = await grant(t, s.accountId, {
      items: [
        { baseId: 'sword_10', rarity: 'epic', ilvl: 10 },
        { baseId: 'sword_10', rarity: 'rare', ilvl: 10 },
        { baseId: 'body_12', rarity: 'epic', ilvl: 12 },
      ],
      gold: 5000,
    });
    const url = '/v1/items/socket';
    const card = { action: 'insertCard', itemId: epic, cardId: 'windmill_moth_card' };
    await expectError(s, 'POST', url, card, 409, 'CARD_NOT_OWNED');
    await grant(t, s.accountId, { cards: { windmill_moth_card: 2 } });
    await expectError(s, 'POST', url, card, 409, 'ITEM_UNIDENTIFIED');
    for (const id of [epic, body]) {
      expect((await call(t, s, 'POST', '/v1/items/identify', { itemId: id })).statusCode).toBe(200);
    }
    await expectError(s, 'POST', url, { ...card, itemId: body }, 409, 'CARD_WRONG_SLOT');
    await expectError(s, 'POST', url, { ...card, cardId: 'no_card' }, 400, 'UNKNOWN_CARD');
    const ok = await call(t, s, 'POST', url, card);
    expect(ok.statusCode, ok.body).toBe(200);
    const o = ok.json<{ item: Item; cards: Record<string, { count: number; gold: number }> }>();
    expect(o.item.cards).toEqual([{ id: 'windmill_moth_card' }]);
    expect(o.item.bound).toBe(true);
    expect(o.cards).toEqual({ windmill_moth_card: { count: 1, gold: 0 } });
    await expectError(s, 'POST', url, card, 409, 'NO_FREE_SOCKET');

    const add = { action: 'addSocket', itemId: epic };
    await expectError(s, 'POST', url, { ...add, itemId: rare }, 409, 'RARITY_TOO_LOW');
    await expectError(s, 'POST', url, add, 409, 'NOT_ENOUGH_MATERIALS');
    await grant(t, s.accountId, { materials: { diamondChisel: 1 } });
    const more = await call(t, s, 'POST', url, add);
    expect(more.statusCode).toBe(200);
    expect(more.json<{ item: Item }>().item.sockets).toBe(2);
    expect((await call(t, s, 'POST', url, card)).statusCode).toBe(200);
  });

  it('fuses three loose cards into a gold card', async () => {
    const s = await guest(t);
    await grant(t, s.accountId, { cards: { mochi_strawberry_card: 2 } });
    const url = '/v1/cards/fuse';
    await expectError(s, 'POST', url, { cardId: 'no_card' }, 400, 'UNKNOWN_CARD');
    await expectError(s, 'POST', url, { cardId: 'mochi_strawberry_card' }, 409, 'NOT_ENOUGH_CARDS');
    await grant(t, s.accountId, { cards: { mochi_strawberry_card: 1 } });
    const res = await call(t, s, 'POST', url, { cardId: 'mochi_strawberry_card' });
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json<{ cards: unknown }>().cards).toEqual({
      mochi_strawberry_card: { count: 0, gold: 1 },
    });
    expect((await me(s)).cards['mochi_strawberry_card']).toEqual({ count: 0, gold: 1 });
  });
});

describe('PUT /v1/items/filter', () => {
  it('validates the rules and settlement applies them; kept drops carry their uuid', async () => {
    const s = await guest(t);
    const url = '/v1/items/filter';
    await expectError(
      s,
      'PUT',
      url,
      { rules: [{ when: {}, action: 'burn' }] },
      400,
      'VALIDATION_ERROR',
    );
    const many = Array.from({ length: 33 }, () => ({ when: {}, action: 'keep' }));
    await expectError(s, 'PUT', url, { rules: many }, 400, 'VALIDATION_ERROR');
    const badClass = { rules: [{ when: { classId: 'wizard' }, action: 'keep' }] };
    await expectError(s, 'PUT', url, badClass, 400, 'UNKNOWN_CLASS');
    const badAffix = { rules: [{ when: { affix: 'nope' }, action: 'keep' }] };
    await expectError(s, 'PUT', url, badAffix, 400, 'UNKNOWN_AFFIX');

    // salvage everything: nothing reaches the bag, ore is credited
    const salvageAll = { rules: [{ when: {}, action: 'salvage' }] };
    const put = await call(t, s, 'PUT', url, salvageAll);
    expect(put.statusCode, put.body).toBe(200);
    expect((await me(s)).player.filterRules).toEqual(salvageAll.rules);
    t.clock.advance(2 * 3600);
    const r1 = await call(t, s, 'POST', '/v1/idle/settle');
    const b1 = r1.json<{
      summary: { items: Record<string, { kept: number; salvaged: number }>; salvageOre: number };
      state: { newItems: unknown[] };
    }>();
    expect(b1.state.newItems).toEqual([]);
    expect(Object.values(b1.summary.items).every((c) => c.kept === 0)).toBe(true);
    expect(b1.summary.salvageOre).toBeGreaterThan(0);

    // keep everything: kept drops in the script point at the stored items. Settlements of
    // ≤ 30 s script every kill; repeat until one drops something.
    expect((await call(t, s, 'PUT', url, { rules: [] })).statusCode).toBe(200);
    type Body = {
      script: { kind: string; action?: string; itemId?: string; itemUid?: string }[];
      state: { newItems: { id: string; baseId: string; legendaryId?: string }[] };
    };
    let b2: Body = { script: [], state: { newItems: [] } };
    let kept: Body['script'] = [];
    for (let i = 0; i < 60 && kept.length === 0; i++) {
      t.clock.advance(30);
      b2 = (await call(t, s, 'POST', '/v1/idle/settle')).json<Body>();
      kept = b2.script.filter((e) => e.kind === 'drop' && e.action === 'keep');
    }
    expect(kept.length).toBeGreaterThan(0);
    expect(kept.length).toBe(b2.state.newItems.length);
    const byId = new Map(b2.state.newItems.map((i) => [i.id, i]));
    for (const e of kept) {
      const item = byId.get(e.itemUid ?? '');
      expect(item, JSON.stringify(e)).toBeDefined();
      expect(item?.legendaryId ?? item?.baseId).toBe(e.itemId);
    }
  });
});

describe('POST /v1/sim/preview', () => {
  it('compares a bag item read-only, at most once per 3 s', async () => {
    const s = await guest(t);
    const [w, hidden, orb] = await grant(t, s.accountId, {
      items: [
        { baseId: 'sword_10', rarity: 'rare', ilvl: 10 },
        { baseId: 'sword_10', rarity: 'epic', ilvl: 10 },
        { baseId: 'orb_1', rarity: 'common', ilvl: 1 },
      ],
    });
    const before = await me(s);
    const chId = before.party[0]?.id;
    const res = await call(t, s, 'POST', '/v1/sim/preview', { characterId: chId, itemId: w }, null);
    expect(res.statusCode, res.body).toBe(200);
    const p = res.json<{
      dpsBefore: number;
      dpsAfter: number;
      dpsChangePct: number;
      seconds: number;
    }>();
    expect(p.seconds).toBe(30);
    expect(p.dpsAfter).toBeGreaterThan(p.dpsBefore);
    expect(p.dpsChangePct).toBeGreaterThan(0);
    // same inputs, same answer (same seed)
    t.clock.advance(3);
    const again = await call(t, s, 'POST', '/v1/sim/preview', { characterId: chId, itemId: w });
    expect(again.json()).toEqual(res.json());
    const limited = await call(t, s, 'POST', '/v1/sim/preview', { characterId: chId, itemId: w });
    expect(limited.statusCode).toBe(429);
    expect(errorCode(limited)).toBe('RATE_LIMITED');

    const cases: [unknown, number, string][] = [
      [{ characterId: chId, itemId: hidden }, 409, 'ITEM_UNIDENTIFIED'],
      [{ characterId: chId, itemId: orb }, 409, 'CLASS_CANNOT_USE'],
      [{ characterId: chId, itemId: before.party[0]?.equipment[0]?.id }, 404, 'ITEM_NOT_FOUND'],
    ];
    for (const [body, status, code] of cases) {
      t.clock.advance(3);
      await expectError(s, 'POST', '/v1/sim/preview', body, status, code);
    }
    expect((await me(s)).player.stateVersion).toBe(before.player.stateVersion);
  });
});
