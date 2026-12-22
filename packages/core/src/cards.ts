// Soul cards (GDD 10): the account's card collection, gold-card fusion, socketing,
// extraction and region-page bonuses. Pure: the collection is plain data passed in and
// returned (server table card_collection), never held in an object.
// Ported from archive/godot-m5 card_book.gd. Socketed card effects: effects.ts cardEntryEffects.
import type { GameData } from './data.js';
import { cloneJson, err, ok, type ItemInstance, type Outcome } from './item.js';
import type { Card, Effect } from './schemas.js';

/** Loose (unsocketed) cards of one id. A record existing = registered in the book. */
export interface CardRecord {
  count: number;
  gold: number;
}

/** cardId -> record. Records are never removed: socketed or fused cards stay registered. */
export type CardCollection = Record<string, CardRecord>;

export function isRegistered(col: CardCollection, cardId: string): boolean {
  return Object.hasOwn(col, cardId);
}

/** Adds `n` loose normal cards; `isNew` when this registers the card for the first time. */
export function addCard(
  col: CardCollection,
  cardId: string,
  n = 1,
): { collection: CardCollection; isNew: boolean } {
  const isNew = !isRegistered(col, cardId);
  const prev = col[cardId] ?? { count: 0, gold: 0 };
  return { collection: { ...col, [cardId]: { ...prev, count: prev.count + n } }, isNew };
}

/** loot.cards.fuseCount loose normal cards -> one gold card (effects × goldMultiplier). */
export function fuseGoldCard(
  data: GameData,
  col: CardCollection,
  cardId: string,
): Outcome<CardCollection, 'NOT_ENOUGH_CARDS'> {
  const need = data.loot.cards.fuseCount;
  const rec = col[cardId];
  if (rec === undefined || rec.count < need) return err('NOT_ENOUGH_CARDS');
  return ok({ ...col, [cardId]: { count: rec.count - need, gold: rec.gold + 1 } });
}

export function freeSockets(item: Pick<ItemInstance, 'sockets' | 'cards'>): number {
  return (item.sockets ?? 0) - (item.cards?.length ?? 0);
}

/** Whether the card's slot (loot.cards.slotMap) allows the item's slot. */
export function cardFits(data: GameData, card: Card, item: Pick<ItemInstance, 'slot'>): boolean {
  return (data.loot.cards.slotMap[card.slot] ?? []).includes(item.slot);
}

export type SocketCardError =
  'UNKNOWN_CARD' | 'NO_CARD' | 'UNIDENTIFIED' | 'NO_FREE_SOCKET' | 'WRONG_SLOT';

/**
 * Sockets one loose card (normal or gold) into a free socket of an identified item. The
 * card stays registered; the item becomes account-bound. Cards cannot be removed except
 * by extractCards, which destroys the item.
 */
export function socketCard<T extends ItemInstance>(
  data: GameData,
  col: CardCollection,
  item: T,
  cardId: string,
  gold = false,
): Outcome<{ collection: CardCollection; item: T }, SocketCardError> {
  const card = data.cards.get(cardId);
  if (card === undefined) return err('UNKNOWN_CARD');
  const rec = col[cardId];
  if (rec === undefined || (gold ? rec.gold : rec.count) <= 0) return err('NO_CARD');
  if (item.identified === false) return err('UNIDENTIFIED');
  if (freeSockets(item) <= 0) return err('NO_FREE_SOCKET');
  if (!cardFits(data, card, item)) return err('WRONG_SLOT');
  const next: CardRecord = gold
    ? { count: rec.count, gold: rec.gold - 1 }
    : { count: rec.count - 1, gold: rec.gold };
  const out = cloneJson(item);
  out.cards = [...(item.cards ?? []), gold ? { id: cardId, gold: true } : { id: cardId }];
  out.bound = true;
  return ok({ collection: { ...col, [cardId]: next }, item: out });
}

/**
 * Soul pliers: every socketed card goes back to the loose pool (gold stays gold). The
 * caller destroys the item and spends the pliers.
 */
export function extractCards(
  col: CardCollection,
  item: Pick<ItemInstance, 'cards'>,
): { collection: CardCollection; cards: string[] } {
  const out: CardCollection = { ...col };
  const cards: string[] = [];
  for (const entry of item.cards ?? []) {
    const prev = out[entry.id] ?? { count: 0, gold: 0 };
    out[entry.id] =
      entry.gold === true
        ? { count: prev.count, gold: prev.gold + 1 }
        : { count: prev.count + 1, gold: prev.gold };
    cards.push(entry.id);
  }
  return { collection: out, cards };
}

export interface PageProgress {
  have: number;
  total: number;
  complete: boolean;
}

export function pageProgress(data: GameData, col: CardCollection, regionId: string): PageProgress {
  const cards = data.regions.get(regionId)?.cardPage?.cards ?? [];
  const have = cards.filter((c) => isRegistered(col, c)).length;
  return { have, total: cards.length, complete: cards.length > 0 && have === cards.length };
}

/** Permanent bonuses of every completed region page (Character.bonusEffects of the party). */
export function cardBookBonus(data: GameData, col: CardCollection): Effect[] {
  const out: Effect[] = [];
  for (const [rid, r] of data.regions) {
    if (pageProgress(data, col, rid).complete) out.push(...cloneJson(r.cardPage?.bonus ?? []));
  }
  return out;
}
