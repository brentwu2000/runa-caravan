// Test-only grants for things settlement time cannot produce reliably in a test (epic gear,
// specific cards, soul crystals / chisels / guard stones, which have no source yet). Writes
// go through the same path as the API: one transaction holding the players row (FOR UPDATE),
// items created by services/inventory.ts (item_audit reason 'test_fixture'), stateVersion+1.
import {
  autoAllocateAttributes,
  autoLearnSkills,
  createCharacter,
  createItem,
  promote,
  Rng,
  type RarityId,
} from '@rune/core';
import type { Prisma } from '../../src/db/client.js';
import { withPlayerLocked } from '../../src/db/tx.js';
import { createItems } from '../../src/services/inventory.js';
import { jsonCounts, jsonStrings, unlockedMapsFor } from '../../src/services/player.js';
import type { TestApp } from './helpers.js';

export interface Grant {
  items?: { baseId: string; rarity: RarityId; ilvl: number }[];
  /** card id -> loose normal cards. */
  cards?: Record<string, number>;
  materials?: Record<string, number>;
  runes?: Record<string, number>;
  gold?: number;
}

let seed = 1;

/** Returns the ids of the created bag items (input order). */
export async function grant(t: TestApp, accountId: string, g: Grant): Promise<string[]> {
  return withPlayerLocked(t.db, accountId, async (tx, p) => {
    // fixture rolls use their own RNG: the player's game RNG is left untouched
    const rng = new Rng(seed++);
    const created = await createItems(
      tx,
      accountId,
      (g.items ?? []).map((i) => ({
        item: createItem(t.game.data, rng, i.baseId, i.rarity, i.ilvl),
        location: 'inventory' as const,
      })),
      'test_fixture',
    );
    for (const [cardId, n] of Object.entries(g.cards ?? {})) {
      await tx.cardCollection.upsert({
        where: { playerId_cardId: { playerId: accountId, cardId } },
        create: { playerId: accountId, cardId, count: n, gold: 0 },
        update: { count: { increment: n } },
      });
    }
    const add = (
      cur: Prisma.JsonValue,
      more: Record<string, number> = {},
    ): Prisma.InputJsonValue => {
      const out = jsonCounts(cur);
      for (const [k, n] of Object.entries(more)) out[k] = (out[k] ?? 0) + n;
      return out;
    };
    await tx.player.update({
      where: { accountId },
      data: {
        gold: p.gold + BigInt(g.gold ?? 0),
        materials: add(p.materials, g.materials),
        runes: add(p.runes, g.runes),
        stateVersion: p.stateVersion + 1,
      },
    });
    return created.map((c) => c.id);
  });
}

/**
 * Test-only progress: promotes the party to `classes` at `level` (auto attributes and
 * skills) and unlocks every map the level allows, in one locked transaction (stateVersion+1).
 * Used where a test needs Lv 10+ (chat) or a party that kills the first MVP.
 */
export async function boostParty(
  t: TestApp,
  accountId: string,
  level: number,
  classes: readonly string[] = ['blade_guard', 'arcanist', 'recruit'],
): Promise<void> {
  const data = t.game.data;
  await withPlayerLocked(t.db, accountId, async (tx, p) => {
    const chars = await tx.character.findMany({
      where: { playerId: accountId },
      orderBy: { slot: 'asc' },
    });
    for (const [i, row] of chars.entries()) {
      const ch = createCharacter(data);
      ch.level = level;
      promote(ch, data, classes[i % classes.length] ?? 'blade_guard');
      autoAllocateAttributes(ch, data);
      autoLearnSkills(ch, data);
      await tx.character.update({
        where: { id: row.id },
        data: { classId: ch.classId, level, xp: 0, stats: ch.allocated, skills: ch.skills },
      });
    }
    await tx.player.update({
      where: { accountId },
      data: {
        level,
        unlockedMaps: unlockedMapsFor(data, jsonStrings(p.unlockedMaps), level),
        stateVersion: p.stateVersion + 1,
      },
    });
  });
}
