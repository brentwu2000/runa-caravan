// POST /v1/idle/settle (GDD 11.2), POST /v1/idle/map and POST /v1/idle/mvp-auto (GDD 6.5).
import type { FastifyInstance } from 'fastify';
import type { AppContext } from '../context.js';
import { withPlayerLocked } from '../db/tx.js';
import { route } from '../http.js';
import { changeMap, setMvpAutoGo, settleIdle, type IdleDeps } from '../services/idle.js';
import { toItemDto } from './common.schema.js';
import { warmLoadout } from './warm.js';
import {
  MapBody,
  MapResponse,
  MvpAutoBody,
  MvpAutoResponse,
  SettleBody,
  SettleResponse,
} from './idle.schema.js';

export function idleRoutes(app: FastifyInstance, ctx: AppContext): void {
  const deps: IdleDeps = {
    data: ctx.data,
    dataVersion: ctx.dataVersion,
    efficiency: ctx.efficiency,
  };

  const warm = (accountId: string): void => warmLoadout(ctx, accountId);

  route(app, ctx, {
    method: 'POST',
    url: '/v1/idle/settle',
    auth: true,
    // The 10 s minimum interval is enforced from lastSettledAt in the transaction; this
    // only caps request floods.
    rateLimit: { max: 12, windowSec: 60 },
    body: SettleBody,
    response: SettleResponse,
    handler: async ({ req, accountId, idem }) => {
      const out = await withPlayerLocked(ctx.db, accountId, async (tx, player) => {
        const r = await settleIdle(deps, tx, accountId, player, ctx.now());
        const created = r.created.map((it) => toItemDto(deps.data, it));
        const body = SettleResponse.parse({
          summary: {
            ...r.result.summary,
            drops: created,
            canClear: r.canClear,
            ...(r.stuckReason === undefined ? {} : { stuckReason: r.stuckReason }),
            guildBonus: r.guildBonus,
            memberLevels: r.party.map((c, i) => ({
              from: c.level - (r.result.summary.levelsGained[i] ?? 0),
              to: c.level,
            })),
            ...(r.result.summary.fallback
              ? {
                  retreat: {
                    fromMapId: r.result.summary.requestedMapId,
                    toMapId: r.result.summary.mapId,
                    ...(r.stuckReason === undefined ? {} : { reason: r.stuckReason }),
                  },
                }
              : {}),
          },
          // kept drops carry the stored item's uuid (itemUid); itemId stays the display id
          script: r.result.script.map(({ newItemIndex, ...ev }) => {
            const uid = newItemIndex === undefined ? undefined : r.created[newItemIndex]?.id;
            return uid === undefined ? ev : { ...ev, itemUid: uid };
          }),
          state: {
            ...r.player,
            party: r.party,
            newItems: created,
            destroyedItemIds: r.destroyedIds,
            cards: r.changedCards,
            bagCount: r.bagCount,
          },
        });
        await idem?.storeInTx(tx, 200, body);
        return { body, loadoutChanged: r.loadoutChanged };
      });
      if (out.loadoutChanged) warm(accountId);
      // leaderboards (GDD 15.2) after commit, best effort
      const st = out.body.state;
      const at = st.lastSettledAt;
      try {
        await ctx.leaderboards.recordLevel(accountId, st.level, at);
        if (out.body.summary.newCards.length > 0)
          await ctx.leaderboards.refreshCards(accountId, at);
      } catch (err) {
        req.log.error({ err }, 'leaderboard update failed');
      }
      return out.body;
    },
  });

  route(app, ctx, {
    method: 'POST',
    url: '/v1/idle/map',
    auth: true,
    rateLimit: { max: 30, windowSec: 60 },
    body: MapBody,
    response: MapResponse,
    handler: async ({ accountId, body, idem }) => {
      const out = await withPlayerLocked(ctx.db, accountId, async (tx, player) => {
        const r = await changeMap(deps, tx, accountId, player, body.mapId, ctx.now());
        const res = MapResponse.parse({ mapId: r.mapId, stateVersion: r.stateVersion });
        await idem?.storeInTx(tx, 200, res);
        return { res, changed: r.changed };
      });
      if (out.changed) warm(accountId);
      return out.res;
    },
  });

  route(app, ctx, {
    method: 'POST',
    url: '/v1/idle/mvp-auto',
    auth: true,
    rateLimit: { max: 30, windowSec: 60 },
    body: MvpAutoBody,
    response: MvpAutoResponse,
    handler: async ({ accountId, body, idem }) =>
      withPlayerLocked(ctx.db, accountId, async (tx, player) => {
        const res = MvpAutoResponse.parse(await setMvpAutoGo(tx, accountId, player, body.enabled));
        await idem?.storeInTx(tx, 200, res);
        return res;
      }),
  });
}
