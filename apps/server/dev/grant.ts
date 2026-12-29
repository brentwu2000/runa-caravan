// DEV ONLY (never imported by src/, refuses NODE_ENV=production): prepares a local test
// account for manual / client acceptance runs, the same way test/integration/fixtures.ts
// does for the server tests. Everything runs in one transaction holding the players row
// (withPlayerLocked, FOR UPDATE); items are created only through services/inventory.ts
// (item_audit reason 'dev_grant'); stateVersion += 1.
//
//   pnpm --filter @rune/server dev:grant -- --account=<uuid> [--backdate-hours=12]
//     [--item=<baseId>:<rarity>:<ilvl>]... [--card=<cardId>:<n>]... [--rune=<id>:<n>]...
//     [--material=<key>:<n>]... [--gold=<n>] [--level=<n>]
//   (--level raises every party member to Lv n with 0 xp; the points are left unspent for
//   the panel's auto stats / auto skills, and the next settle opens the maps of that level)
//   pnpm --filter @rune/server dev:grant -- --account=<uuid> --close-mvp=<eventId>
//
// --close-mvp ends an open MVP window now (closes_at = now, nothing else): the scheduler's
// next check closes it the normal way (first kill / top damage, mvp.end, notices). Only
// this; the account is left untouched.
//
// --backdate-hours moves lastSettledAt back (like the tests' clock.advance): the next
// POST /idle/settle then grants that much idle time through the normal settlement.
// Prints {"itemIds": [...]} (input order).
import { createItem, fnv1a32, Rng, type RarityId } from '@rune/core';
import type { Prisma } from '../src/db/client.js';
import { createPrisma } from '../src/db/client.js';
import { withPlayerLocked } from '../src/db/tx.js';
import { loadGameData } from '../src/gameData.js';
import { recordGold } from '../src/services/economy.js';
import { createItems } from '../src/services/inventory.js';
import { jsonCounts } from '../src/services/player.js';

if (process.env['NODE_ENV'] === 'production') {
  console.error('dev:grant refuses to run with NODE_ENV=production');
  process.exit(1);
}

const args = process.argv.slice(2);
const one = (name: string): string | undefined =>
  args.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
const many = (name: string): string[][] =>
  args.filter((a) => a.startsWith(`--${name}=`)).map((a) => a.slice(name.length + 3).split(':'));
const counts = (name: string): Record<string, number> =>
  Object.fromEntries(many(name).map(([k, n]) => [k ?? '', Number(n ?? '1')]));

const accountId = one('account');
const databaseUrl = process.env['DATABASE_URL'];
if (accountId === undefined || databaseUrl === undefined) {
  console.error('usage: dev:grant --account=<uuid> ... (DATABASE_URL from .env)');
  process.exit(2);
}

const game = loadGameData();
const db = createPrisma(databaseUrl, 2);
const items = many('item').map(([baseId, rarity, ilvl]) => ({
  baseId: baseId ?? '',
  rarity: (rarity ?? 'common') as RarityId,
  ilvl: Number(ilvl ?? '1'),
}));
const backdateHours = Number(one('backdate-hours') ?? '0');
const level = Number(one('level') ?? '0');
const now = Date.now();

const closeMvp = one('close-mvp');
if (closeMvp !== undefined) {
  try {
    const { count } = await db.mvpEvent.updateMany({
      where: { id: closeMvp, closedAt: null },
      data: { closesAt: new Date(now) },
    });
    console.log(JSON.stringify({ closing: count }));
  } finally {
    await db.$disconnect();
  }
  process.exit(0);
}

try {
  const ids = await withPlayerLocked(db, accountId, async (tx, p) => {
    // dev rolls use their own RNG: the player's game RNG is left untouched
    const rng = new Rng(fnv1a32(`${accountId}:${now}`));
    const created = await createItems(
      tx,
      accountId,
      items.map((i) => ({
        item: createItem(game.data, rng, i.baseId, i.rarity, i.ilvl),
        location: 'inventory' as const,
      })),
      'dev_grant',
    );
    for (const [cardId, n] of Object.entries(counts('card'))) {
      await tx.cardCollection.upsert({
        where: { playerId_cardId: { playerId: accountId, cardId } },
        create: { playerId: accountId, cardId, count: n, gold: 0, firstAt: new Date(now) },
        update: { count: { increment: n } },
      });
    }
    const add = (cur: Prisma.JsonValue, more: Record<string, number>): Prisma.InputJsonValue => {
      const out = jsonCounts(cur);
      for (const [k, n] of Object.entries(more)) out[k] = (out[k] ?? 0) + n;
      return out;
    };
    if (level > 0) {
      const max = game.data.progression.levelCap;
      await tx.character.updateMany({
        where: { playerId: accountId, level: { lt: level } },
        data: { level: Math.min(level, max), xp: 0 },
      });
    }
    const goldDelta = BigInt(Number(one('gold') ?? '0'));
    await recordGold(tx, now, accountId, 'dev_grant', goldDelta);
    await tx.player.update({
      where: { accountId },
      data: {
        gold: p.gold + goldDelta,
        materials: add(p.materials, counts('material')),
        runes: add(p.runes, counts('rune')),
        stateVersion: p.stateVersion + 1,
        ...(backdateHours > 0
          ? { lastSettledAt: new Date(now - Math.round(backdateHours * 3_600_000)) }
          : {}),
      },
    });
    return created.map((c) => c.id);
  });
  console.log(JSON.stringify({ itemIds: ids }));
} finally {
  await db.$disconnect();
}
