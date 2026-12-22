// Credits core Drop lists outside idle settlement (MVP challenge, MVP bonus rolls): items go
// through the pickup filter and full-bag rule (core pickupItem, GDD 9.7) and are stored by
// services/inventory.ts; cards, runes and materials are added to the player's counters.
// Runs inside the caller's LockedTx; the caller writes the players row (stateVersion + 1).
import {
  addCard,
  pickupItem,
  type CardCollection,
  type Drop,
  type GameData,
  type ItemInstance,
} from '@rune/core';
import type { LockedTx, PlayerRow } from '../db/tx.js';
import { createItems, destroyItems, type ItemRecord } from './inventory.js';
import { filterRulesOf, jsonCounts, type IdleState } from './player.js';

interface BagSlot {
  /** Stored item, or a pending new item (tag = which batch it came from). */
  stored?: ItemRecord;
  item: ItemInstance;
  tag?: string;
}

export class DropCredit {
  private readonly bag: BagSlot[];
  private readonly destroyed: string[] = [];
  gold = 0;
  readonly materials: Record<string, number>;
  readonly runes: Record<string, number>;
  /** Credited this time (deltas). */
  readonly gainedMaterials: Record<string, number> = {};
  readonly gainedRunes: string[] = [];
  readonly gainedCards: string[] = [];
  readonly newCards: string[] = [];
  cards: CardCollection;
  private readonly changedCards = new Set<string>();

  constructor(
    private readonly data: GameData,
    private readonly player: PlayerRow,
    st: IdleState,
  ) {
    this.bag = st.bag.map((r) => ({ stored: r, item: r.item }));
    this.materials = jsonCounts(player.materials);
    this.runes = jsonCounts(player.runes);
    this.cards = { ...st.cards };
  }

  private addMaterial(id: string, n: number): void {
    if (n <= 0) return;
    this.materials[id] = (this.materials[id] ?? 0) + n;
    this.gainedMaterials[id] = (this.gainedMaterials[id] ?? 0) + n;
  }

  add(drops: readonly Drop[], tag: string): void {
    const ore = this.data.loot.materialId;
    for (const d of drops) {
      switch (d.kind) {
        case 'item': {
          const res = pickupItem(
            this.data,
            filterRulesOf(this.player),
            this.bag.map((s) => s.item),
            this.player.bagCapacity,
            d.item,
          );
          this.gold += res.gold;
          this.addMaterial(ore, res.ore);
          if (res.action !== 'keep') break;
          if (res.displacedIndex !== null) {
            const [out] = this.bag.splice(res.displacedIndex, 1);
            if (out?.stored !== undefined) this.destroyed.push(out.stored.id);
          }
          this.bag.push({ item: d.item, tag });
          break;
        }
        case 'card': {
          const r = addCard(this.cards, d.id);
          this.cards = r.collection;
          this.gainedCards.push(d.id);
          if (r.isNew) this.newCards.push(d.id);
          this.changedCards.add(d.id);
          break;
        }
        case 'rune':
          this.runes[d.id] = (this.runes[d.id] ?? 0) + 1;
          this.gainedRunes.push(d.id);
          break;
        case 'material':
          this.addMaterial(d.id, d.count);
          break;
      }
    }
  }

  /** Writes items (with item_audit) and card records; returns created items by tag. */
  async flush(
    tx: LockedTx,
    accountId: string,
    reason: string,
    now: number,
  ): Promise<{
    created: ItemRecord[];
    byTag: Map<string, ItemRecord[]>;
    destroyedIds: string[];
    changedCards: CardCollection;
    bagCount: number;
  }> {
    await destroyItems(tx, accountId, this.destroyed, `${reason}_full_bag`);
    const pending = this.bag.filter((s) => s.stored === undefined);
    const created = await createItems(
      tx,
      accountId,
      pending.map((s) => ({ item: s.item, location: 'inventory' as const })),
      reason,
    );
    const byTag = new Map<string, ItemRecord[]>();
    pending.forEach((s, i) => {
      const rec = created[i];
      if (rec === undefined) return;
      const list = byTag.get(s.tag ?? '') ?? [];
      list.push(rec);
      byTag.set(s.tag ?? '', list);
    });
    const changedCards: CardCollection = {};
    for (const cardId of this.changedCards) {
      const rec = this.cards[cardId];
      if (rec === undefined) continue;
      changedCards[cardId] = { count: rec.count, gold: rec.gold };
      await tx.cardCollection.upsert({
        where: { playerId_cardId: { playerId: accountId, cardId } },
        create: {
          playerId: accountId,
          cardId,
          count: rec.count,
          gold: rec.gold,
          firstAt: new Date(now),
        },
        update: { count: rec.count, gold: rec.gold },
      });
    }
    return {
      created,
      byTag,
      destroyedIds: [...this.destroyed],
      changedCards,
      bagCount: this.bag.length,
    };
  }
}
