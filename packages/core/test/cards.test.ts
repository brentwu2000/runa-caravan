// M4 soul cards: data coverage, sockets, collection book, gold fusion, extraction, region
// page bonus. Ported from archive/godot-m5 tests/card_test.gd.
import { describe, expect, it } from 'vitest';
import {
  addCard,
  cardBookBonus,
  cardEntryEffects,
  collectEffects,
  computeStats,
  createCharacter,
  createItem,
  extractCards,
  fuseGoldCard,
  identifyItem,
  isRegistered,
  pageProgress,
  Rng,
  scaleEffect,
  socketCard,
  type CardCollection,
  type Effect,
  type GearItem,
} from '../src/index.js';
import { loadGameData } from './gameData.js';

const data = loadGameData();
const cfg = data.loot;

function unwrap<T>(r: { ok: true; value: T } | { ok: false; error: string }): T {
  if (!r.ok) throw new Error(`unexpected error ${r.error}`);
  return r.value;
}

function armor(sockets: number): GearItem {
  return { ...identifyItem(cfg, createItem(data, new Rng(1), 'body_12', 'epic', 12)), sockets };
}

function owned(col: CardCollection, id: string, n: number): CardCollection {
  return addCard(col, id, n).collection;
}

describe('card data', () => {
  it('every non-shell monster card has effects (>= 30)', () => {
    let withEffects = 0;
    for (const [cid, c] of data.cards) {
      if (data.monsters.get(c.monsterId)?.shell === true) continue;
      expect(c.effects.length, `${cid} has no effects`).toBeGreaterThan(0);
      withEffects += 1;
    }
    expect(withEffects).toBeGreaterThanOrEqual(30);
  });
});

describe('sockets', () => {
  it('a socketed card shows up in collectEffects and in stats', () => {
    const col = owned({}, 'mochi_strawberry_card', 1);
    const r = unwrap(socketCard(data, col, armor(1), 'mochi_strawberry_card'));
    const ch = createCharacter(data);
    ch.equipment.body = r.item;
    const es = collectEffects(ch, data);
    expect(es.stats.some((e) => e.source === 'card:mochi_strawberry_card')).toBe(true);
    const base = computeStats(createCharacter(data), data).stats['maxHp'] ?? 0;
    expect(computeStats(ch, data).stats['maxHp'] ?? 0).toBeGreaterThan(base);
  });

  it('socket rules: no card, wrong slot, unidentified, no free socket, accessory / any', () => {
    let col: CardCollection = {};
    expect(socketCard(data, col, armor(1), 'mochi_strawberry_card')).toEqual({
      ok: false,
      error: 'NO_CARD',
    });
    expect(socketCard(data, col, armor(1), 'no_such_card')).toEqual({
      ok: false,
      error: 'UNKNOWN_CARD',
    });
    col = owned(col, 'mochi_strawberry_card', 2);
    col = owned(col, 'windmill_moth_card', 1);
    expect(socketCard(data, col, armor(1), 'windmill_moth_card')).toEqual({
      ok: false,
      error: 'WRONG_SLOT',
    });
    const hidden: GearItem = { ...armor(1), identified: false };
    expect(socketCard(data, col, hidden, 'mochi_strawberry_card')).toEqual({
      ok: false,
      error: 'UNIDENTIFIED',
    });
    const r = unwrap(socketCard(data, col, armor(1), 'mochi_strawberry_card'));
    expect(socketCard(data, r.collection, r.item, 'mochi_strawberry_card')).toEqual({
      ok: false,
      error: 'NO_FREE_SOCKET',
    });
    expect(r.collection['mochi_strawberry_card']?.count).toBe(1);
    expect(col['mochi_strawberry_card']?.count).toBe(2); // input untouched
    const ring = identifyItem(cfg, createItem(data, new Rng(2), 'ring_15', 'epic', 15));
    const withGilded = owned(r.collection, 'gilded_mochi_card', 1);
    expect(socketCard(data, withGilded, ring, 'gilded_mochi_card').ok).toBe(true);
  });

  it('a socketed card still counts in the collection', () => {
    let col: CardCollection = {};
    const first = addCard(col, 'mochi_strawberry_card');
    expect(first.isNew).toBe(true);
    const second = addCard(first.collection, 'mochi_strawberry_card');
    expect(second.isNew).toBe(false);
    col = second.collection;
    let item = armor(2);
    for (let i = 0; i < 2; i++) {
      const r = unwrap(socketCard(data, col, item, 'mochi_strawberry_card'));
      col = r.collection;
      item = r.item;
    }
    expect(col['mochi_strawberry_card']?.count).toBe(0);
    expect(isRegistered(col, 'mochi_strawberry_card')).toBe(true);
    expect(pageProgress(data, col, 'wheatfield').have).toBe(1);
  });
});

describe('gold cards', () => {
  it('fusion takes fuseCount cards and scales effects by goldMultiplier', () => {
    let col = owned({}, 'mochi_strawberry_card', 2);
    expect(fuseGoldCard(data, col, 'mochi_strawberry_card')).toEqual({
      ok: false,
      error: 'NOT_ENOUGH_CARDS',
    });
    col = owned(col, 'mochi_strawberry_card', 1);
    col = unwrap(fuseGoldCard(data, col, 'mochi_strawberry_card'));
    expect(col['mochi_strawberry_card']).toEqual({ count: 0, gold: 1 });
    expect(socketCard(data, col, armor(1), 'mochi_strawberry_card').ok).toBe(false);
    const r = unwrap(socketCard(data, col, armor(1), 'mochi_strawberry_card', true));
    expect(r.collection['mochi_strawberry_card']).toEqual({ count: 0, gold: 0 });
    const entry = r.item.cards[0];
    expect(entry).toEqual({ id: 'mochi_strawberry_card', gold: true });
    const fx = cardEntryEffects(data, entry ?? { id: '' }) as { value?: number }[];
    expect(fx[0]?.value).toBeCloseTo(0.12, 6);
    expect(fx[1]?.value).toBeCloseTo(3, 6);
  });

  it('chance scales capped at 1, everyN does not, penalties are not amplified', () => {
    const t = scaleEffect(
      {
        kind: 'trigger',
        on: 'hit',
        chance: 0.8,
        everyN: 10,
        action: { do: 'damage', multiplier: 2 },
      } as Effect,
      1.5,
    ) as { chance: number; everyN: number; action: { multiplier: number } };
    expect(t.chance).toBe(1);
    expect(t.everyN).toBe(10);
    expect(t.action.multiplier).toBe(3);
    const pen = scaleEffect({ kind: 'stat', stat: 'aps', op: 'mul', value: -0.03 } as Effect, 1.5);
    expect((pen as { value: number }).value).toBe(-0.03);
  });
});

describe('extraction and pages', () => {
  it('soul pliers return every socketed card (gold stays gold)', () => {
    let col = owned({}, 'mochi_strawberry_card', 4);
    col = unwrap(fuseGoldCard(data, col, 'mochi_strawberry_card'));
    let item = armor(2);
    for (const gold of [false, true]) {
      const r = unwrap(socketCard(data, col, item, 'mochi_strawberry_card', gold));
      col = r.collection;
      item = r.item;
    }
    expect(col['mochi_strawberry_card']).toEqual({ count: 0, gold: 0 });
    const out = extractCards(col, item);
    expect(out.cards).toEqual(['mochi_strawberry_card', 'mochi_strawberry_card']);
    expect(out.collection['mochi_strawberry_card']).toEqual({ count: 1, gold: 1 });
  });

  it('completing a region page gives its bonus to the party', () => {
    const cards = data.regions.get('wheatfield')?.cardPage?.cards ?? [];
    expect(cards.length).toBeGreaterThan(1);
    let col: CardCollection = {};
    for (const c of cards.slice(0, -1)) col = owned(col, c, 1);
    expect(cardBookBonus(data, col)).toEqual([]);
    expect(pageProgress(data, col, 'wheatfield').complete).toBe(false);
    col = owned(col, cards[cards.length - 1] ?? '', 1);
    expect(pageProgress(data, col, 'wheatfield')).toEqual({
      have: cards.length,
      total: cards.length,
      complete: true,
    });
    const bonus = cardBookBonus(data, col);
    expect(bonus).toHaveLength(1);
    const ch = createCharacter(data);
    ch.bonusEffects = bonus;
    expect(computeStats(ch, data).economy['xpGain'] ?? 0).toBeCloseTo(0.05, 6);
  });
});
