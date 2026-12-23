// POST /v1/items/identify | refine | reforge | socket | extract-cards | salvage, PUT /v1/items/filter
// (ARCHITECTURE 3). Each write locks the players row, changes items only through
// services/inventory.ts and bumps stateVersion; changing an equipped item needs a recent
// settlement and re-warms the efficiency cache.
import type { FastifyInstance } from 'fastify';
import type { AppContext } from '../context.js';
import { withPlayerLocked, type LockedTx, type PlayerRow } from '../db/tx.js';
import { route } from '../http.js';
import {
  extractItemCards,
  identify,
  refine,
  reforge,
  salvageItems,
  setFilter,
  socket,
  type ItemWrite,
  type RefineWrite,
} from '../services/items.js';
import { announceRefine, refineAnnounced } from '../services/announce.js';
import { toItemDto } from './common.schema.js';
import {
  ExtractCardsBody,
  ExtractCardsResponse,
  FilterBody,
  FilterResponse,
  IdentifyBody,
  IdentifyResponse,
  ItemWriteResponse,
  RefineBody,
  RefineResponse,
  ReforgeBody,
  SalvageBody,
  SalvageResponse,
  SocketBody,
  SocketResponse,
} from './items.schema.js';
import { warmLoadout } from './warm.js';

export function itemRoutes(app: FastifyInstance, ctx: AppContext): void {
  /** Runs a single-item write: lock, apply, store the idempotent response, re-warm. */
  const itemWrite = async <W extends ItemWrite, R>(
    accountId: string,
    idem: { storeInTx: (tx: LockedTx, status: number, body: unknown) => Promise<void> } | undefined,
    run: (tx: LockedTx, player: PlayerRow) => Promise<W>,
    shape: (w: W) => R,
  ): Promise<R> => {
    const out = await withPlayerLocked(ctx.db, accountId, async (tx, player) => {
      const w = await run(tx, player);
      const res = shape(w);
      await idem?.storeInTx(tx, 200, res);
      return { res, changed: w.loadoutChanged };
    });
    if (out.changed) warmLoadout(ctx, accountId);
    return out.res;
  };
  const base = (
    w: ItemWrite,
  ): {
    stateVersion: number;
    item: ReturnType<typeof toItemDto>;
    gold: number;
    materials: Record<string, number>;
  } => ({
    stateVersion: w.stateVersion,
    item: toItemDto(ctx.data, w.item),
    gold: w.gold,
    materials: w.materials,
  });

  route(app, ctx, {
    method: 'POST',
    url: '/v1/items/identify',
    auth: true,
    rateLimit: { max: 120, windowSec: 60 },
    body: IdentifyBody,
    response: IdentifyResponse,
    handler: ({ accountId, body, idem }) =>
      itemWrite(
        accountId,
        idem,
        (tx, p) => identify(ctx.data, tx, accountId, p, body, ctx.now()),
        (w) => IdentifyResponse.parse({ ...base(w), costGold: w.costGold }),
      ),
  });

  route(app, ctx, {
    method: 'POST',
    url: '/v1/items/refine',
    auth: true,
    rateLimit: { max: 60, windowSec: 60 },
    body: RefineBody,
    response: RefineResponse,
    handler: async ({ req, accountId, body, idem }) => {
      let done: RefineWrite | undefined;
      const res = await itemWrite(
        accountId,
        idem,
        async (tx, p) => (done = await refine(ctx.data, tx, accountId, p, body, ctx.now())),
        (w) =>
          RefineResponse.parse({
            ...base(w),
            success: w.success,
            from: w.from,
            to: w.to,
            guardUsed: w.guardUsed,
            cost: w.cost,
          }),
      );
      // committed: announce a +10 success on the system channel (GDD 15.5)
      if (done !== undefined && refineAnnounced(ctx.data, done.from, done.to, done.success)) {
        const deps = { db: ctx.db, data: ctx.data, chat: ctx.chat, log: req.log };
        await announceRefine(deps, accountId, done.item.item, done.to);
      }
      return res;
    },
  });

  route(app, ctx, {
    method: 'POST',
    url: '/v1/items/reforge',
    auth: true,
    rateLimit: { max: 60, windowSec: 60 },
    body: ReforgeBody,
    response: ItemWriteResponse,
    handler: ({ accountId, body, idem }) =>
      itemWrite(
        accountId,
        idem,
        (tx, p) => reforge(ctx.data, tx, accountId, p, body, ctx.now()),
        (w) => ItemWriteResponse.parse(base(w)),
      ),
  });

  route(app, ctx, {
    method: 'POST',
    url: '/v1/items/socket',
    auth: true,
    rateLimit: { max: 60, windowSec: 60 },
    body: SocketBody,
    response: SocketResponse,
    handler: ({ accountId, body, idem }) =>
      itemWrite(
        accountId,
        idem,
        (tx, p) => socket(ctx.data, tx, accountId, p, body, ctx.now()),
        (w) => SocketResponse.parse({ ...base(w), cards: w.cards }),
      ),
  });

  route(app, ctx, {
    method: 'POST',
    url: '/v1/items/extract-cards',
    auth: true,
    rateLimit: { max: 30, windowSec: 60 },
    body: ExtractCardsBody,
    response: ExtractCardsResponse,
    handler: ({ accountId, body, idem }) =>
      withPlayerLocked(ctx.db, accountId, async (tx, player) => {
        const res = ExtractCardsResponse.parse(
          await extractItemCards(ctx.data, tx, accountId, player, body.itemId),
        );
        await idem?.storeInTx(tx, 200, res);
        return res;
      }),
  });

  route(app, ctx, {
    method: 'POST',
    url: '/v1/items/salvage',
    auth: true,
    rateLimit: { max: 60, windowSec: 60 },
    body: SalvageBody,
    response: SalvageResponse,
    handler: ({ accountId, body, idem }) =>
      withPlayerLocked(ctx.db, accountId, async (tx, player) => {
        const r = await salvageItems(ctx.data, tx, accountId, player, body.itemIds);
        const res = SalvageResponse.parse({ salvagedItemIds: body.itemIds, ...r });
        await idem?.storeInTx(tx, 200, res);
        return res;
      }),
  });

  route(app, ctx, {
    method: 'PUT',
    url: '/v1/items/filter',
    auth: true,
    rateLimit: { max: 30, windowSec: 60 },
    body: FilterBody,
    response: FilterResponse,
    handler: ({ accountId, body, idem }) =>
      withPlayerLocked(ctx.db, accountId, async (tx, player) => {
        const r = FilterResponse.parse(
          await setFilter(ctx.data, tx, accountId, player, body.rules),
        );
        await idem?.storeInTx(tx, 200, r);
        return r;
      }),
  });
}
